/**
 * Always https, everywhere a person can land.
 *
 * A CRM holds customer names, prices, drawings and the audit trail of who did
 * what. Readable over http on a hotel network that is not a bug about TLS
 * configuration, it is the whole workspace on a shared pipe - and Chrome, Edge
 * and Safari all put "Not secure" in the address bar for exactly that reason.
 *
 * Two rules, both testable without a server:
 *
 *  - A request that did not arrive over TLS is answered with a 308 that moves
 *    it to the same path over https. 308 rather than 301 keeps the method and
 *    the body, so the rare form submitted before the redirect finishes is
 *    finished over https instead of being silently turned into a GET.
 *  - Loopback is exempt, because `wrangler dev` speaks http and nothing else.
 *    A deployed Worker cannot reach a loopback address at all, so the exemption
 *    cannot weaken production.
 */

/** Hostnames where plain http is the only thing a local dev server can speak. */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  'localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0',
]);

/**
 * Was this request made over TLS?
 *
 * `request.url` is the scheme Cloudflare accepted, which is the truth at the
 * edge. `x-forwarded-proto` is read as well, because this Worker can sit behind
 * another proxy in front of the same host: that proxy terminating TLS turns the
 * request it forwards into an http one, and a redirect that ignored the header
 * would loop forever against it.
 */
export function isHttpsRequest(request: Request): boolean {
  if (new URL(request.url).protocol === 'https:') return true;
  const forwarded = String(request.headers.get('x-forwarded-proto') || '')
    .split(',')[0].trim().toLowerCase();
  if (forwarded === 'https') return true;
  return false;
}

/**
 * Can this page be shown inside somebody else's frame?
 *
 * A workspace is normally its own tab, and `frame-ancestors 'self'` says so.
 * But a preview server - the one this project runs while somebody is looking at
 * a change - is shown inside a frame on a different host, and the strict rule
 * makes that frame blank with no error the person can act on. So the escape
 * hatch is narrow and named: only a plain-http request (which `httpsTarget`
 * would have redirected away from on any real deployment), and only a host that
 * is loopback or ends in an e2b.app preview domain. Production is not widened.
 */
export function frameAncestorsFor(request: Request): string {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  // Only the preview domain, and only over plain http: a localhost request is a
  // developer's own browser on their own machine, and it keeps the strict rule
  // so the safety check that reads these headers still means something.
  if (url.protocol === 'http:' && host.endsWith('.e2b.app')) {
    return "frame-ancestors 'self' https://*.e2b.app";
  }
  return "frame-ancestors 'self'";
}

/**
 * Where this request should be sent instead, or `null` when it is already where
 * it belongs.
 *
 * The whole URL is kept - path, query and any fragment-free search string -
 * because a link to one challan in somebody's WhatsApp should still open that
 * challan, not the dashboard.
 */
export function httpsTarget(request: Request): string | null {
  const url = new URL(request.url);
  if (isHttpsRequest(request)) return null;
  if (LOOPBACK_HOSTS.has(url.hostname)) return null;
  const target = new URL(url.toString());
  target.protocol = 'https:';
  // A default port left over from the http URL is wrong on the https one.
  if (target.port === '80') target.port = '';
  return target.toString();
}

/**
 * Make a URL the workspace hands to somebody else https.
 *
 * A button in an inbox is clicked from a phone on a mobile network, and a link
 * inside a PDF is opened wherever the customer happens to be: an http one is a
 * "not secure" warning at best and a plain-text workspace at worst. Loopback is
 * left alone so a dev server's links still work, and anything that does not
 * parse is returned untouched rather than mangled.
 */
export function forceHttpsUrl(raw: string): string {
  const text = String(raw || '').trim();
  if (!text) return '';
  try {
    const u = new URL(text);
    if (u.protocol === 'http:' && !LOOPBACK_HOSTS.has(u.hostname)) u.protocol = 'https:';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return text;
  }
}
