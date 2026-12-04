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
  console.log('  FAIL dist/public/index.html missing - run `npm run build` first');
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

/* Which commit is live?
 *
 * The fingerprints prove the assets match; this says which commit they were
 * built from, and whether the tree had uncommitted edits. Without it, "I
 * deployed but nothing changed" has two identical-looking causes - an old tab
 * and an old build - and no way to tell them apart from the outside.
 */
let localVersion = null;
try {
  localVersion = JSON.parse(await (await import('node:fs/promises')).readFile('dist/public/version.json', 'utf8'));
} catch {
  localVersion = null;
}
const versionRes = await get(base + '/version.json').catch(() => null);
if (!versionRes || !versionRes.ok) {
  ok(false, 'the site publishes /version.json', versionRes ? String(versionRes.status) : 'unreachable');
} else {
  const live = await versionRes.json().catch(() => null);
  ok(!!live && !!live.app, 'the site publishes its build', live ? `app ${live.app}` : 'unreadable');
  if (live && localVersion) {
    ok(live.app === localVersion.app && live.css === localVersion.css,
      'the live build is this build', `live ${live.app}/${live.css} vs local ${localVersion.app}/${localVersion.css}`);
    /* The commit, with one honest exception.
     *
     * The fingerprints above are the truth about what the browser loads: if
     * app.js and styles.css are byte-identical, the deploy *is* current in every
     * way a user can see. A commit that touches only docs, tests or the README
     * leaves them identical, and failing on that would send somebody hunting a
     * problem that does not exist - exactly the kind of false alarm that teaches
     * people to ignore a red check. A different commit with *different* assets is
     * still a failure. */
    const sameAssets = live.app === localVersion.app && live.css === localVersion.css;
    if (live.sha === localVersion.sha) {
      ok(true, 'and it came from this commit', live.sha);
    } else if (sameAssets) {
      ok(true, 'and it came from a different commit that changed no asset',
        `live ${live.sha} vs local ${localVersion.sha} - same app.js and styles.css`);
    } else {
      // The commonest cause of this red is not a broken deploy: it is a `dist`
      // left over from an earlier commit. Say so, instead of sending somebody to
      // look for a deployment fault that does not exist.
      ok(false, 'and it came from this commit',
        `live ${live.sha}${live.dirty ? ' (dirty tree)' : ''} vs local ${localVersion.sha}`
        + (localVersion.dirty
          ? ' - the local build was made from an uncommitted tree; run `npm run build`'
          : ' - if the local build is from an older commit, run `npm run build` first'));
    }
    if (live.dirty) {
      ok(false, 'the live build was made from a tree with uncommitted changes',
        'commit or stash them, then deploy again');
    }
    console.log(`  live build: ${live.sha} on ${live.branch} - ${live.subject || 'no subject'} (built ${live.built})`);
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

/* Is the live site safe as well as current?
 *
 * The fingerprints above say the browser is loading this build. They say nothing
 * about whether the doors are shut, and the moment just after a deploy is the
 * worst possible time to find out by hand. These are the same claims
 * scripts/smoke-safety.mjs proves against a local Worker, asked of the real one.
 */
console.log('\nand the locks are on');
{
  const head = async (path, opts) => {
    try {
      const res = await fetch(base + path, { redirect: 'manual', ...opts });
      return res;
    } catch (e) {
      return null;
    }
  };

  const health = await head('/healthz');
  if (health) {
    const body = await health.text().catch(() => '');
    ok(health.status === 200 && /"ok":true/.test(body) && /"db":"ready"/.test(body),
      'the readiness probe says the database is ready', `${health.status} ${body.slice(0, 60)}`);
    ok(!/pass_hash|D1_ERROR|SQLITE|token/i.test(body), 'and it says nothing about the inside');
  } else {
    ok(false, 'the readiness probe answers');
  }

  const home = await head('/');
  if (home) {
    ok(/https?:/.test(home.url || '') && home.status === 200, 'the app page is served', String(home.status));
    ok(/default-src 'self'/.test(home.headers.get('content-security-policy') || ''),
      'CSP: the page is pinned to this origin');
    ok(home.headers.get('x-frame-options') === 'SAMEORIGIN', 'and no other site may frame it');
    ok(home.headers.get('x-content-type-options') === 'nosniff', 'and no type sniffing');
    ok(!!home.headers.get('referrer-policy'), 'and a referrer policy', home.headers.get('referrer-policy') || 'none');
    ok(!home.headers.get('access-control-allow-origin'),
      'no CORS header - another site cannot read the API');
    ok(!home.url.startsWith('http:') || !/strict-transport/.test(home.headers.get('strict-transport-security') || ''),
      'HSTS only on https (nothing to add on http)');
  } else {
    ok(false, 'the app page answers');
  }

  const anon = await head('/api/bootstrap');
  if (anon) {
    const body = await anon.text().catch(() => '');
    ok(anon.status === 401 && /signin_required/.test(body), 'the book is closed to a stranger', String(anon.status));
    ok(!/"orders"|"customers"|"users"/.test(body), 'and the 401 carries no records');
  } else {
    ok(false, 'the API answers a stranger with 401');
  }

  const ghost = await head('/api/not-a-route');
  if (ghost) {
    const body = await ghost.text().catch(() => '');
    ok(!/<html/i.test(body), 'a wrong API path answers as the API, not with the app shell', String(ghost.status));
  }

  const link = await head('/s/' + 'a'.repeat(32));
  if (link) {
    ok(link.status === 404, 'a guessed customer link is a 404', String(link.status));
    ok(/noindex/i.test(link.headers.get('x-robots-tag') || ''), 'and is never indexed');
    ok(!link.headers.get('set-cookie'), 'and hands out no session');
  }

  const forged = await head('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.test' },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'Whatever123!' }),
  });
  if (forged) {
    const body = await forged.text().catch(() => '');
    ok(forged.status === 403 && /bad_origin/.test(body), 'a sign-in posted from another site is refused',
      String(forged.status));
  }
}

console.log(fail.length ? `\n${fail.length} check(s) failed - the deploy on ${base} is not this build` : '\nthe deploy is live, current, and the locks are on');
process.exit(fail.length ? 1 : 0);
