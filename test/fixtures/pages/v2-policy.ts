// Crawl-policy pages: robots.txt targets (a link, a JS navigation and a sub-resource into the
// disallowed /private/ path, the Allow override, the path+query rule), a dead end, and an excluded
// route (/v2/admin/old) whose only way in is a page with no other exits.
// robots-txt-respect adds the history.pushState soft navigations: "Show private notes" into the
// disallowed /private/soft (no navigation request to abort) and "Show notes tab", an allowed one.
import type { AssetRoutes, CookieGates, HtmlRoutes, RedirectRoutes, StreamRoutes } from './index.ts';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const toLinks = `<a href="/v2/robots-links">Back to policy links</a>`;

export const v2Policy: HtmlRoutes = {
  // "Open private page" (not "... report": 'report' is an action pattern, so the button would never
  // be pressed and the JS navigation never tried).
  // The notes panel is rendered by the "Show notes tab" pushState, and by the server for
  // ?tab=notes, so that URL is addressable.
  '/v2/robots-links': ({ url }) => `<main><h1>Crawler policy links</h1><a href="/v2/">Hub</a>
    <ul>
      <li><a href="/private/report">Private report</a></li>
      <li><a href="/private/public-note">Public note</a></li>
      <li><a href="/v2/search?draft=1">Draft search</a></li>
      <li><a href="/v2/search?q=ok">Search ok</a></li>
    </ul>
    <button type="button" onclick="location.href='/private/js'">Open private page</button>
    <button type="button" onclick="history.pushState({}, '', '/private/soft'); document.querySelector('main').innerHTML = '<h1>Private notes</h1><p>Rendered client-side after a pushState.</p>'">Show private notes</button>
    <button type="button" onclick="history.pushState({}, '', '/v2/robots-links?tab=notes'); document.getElementById('notes').hidden = false">Show notes tab</button>
    <section id="notes" aria-label="Notes"${url.searchParams.get('tab') === 'notes' ? '' : ' hidden'}><h2>Notes</h2><p>Notes panel.</p></section>
    <img src="/private/pixel.svg" alt="pixel" width="8" height="8"></main>`,
  // Not linked from the hub: a redirect follow is immediate, so it would shorten the request gaps
  // other crawls of the hub measure.
  // "Open partner page" navigates to the second listener, which redirects back into /private/.
  '/v2/robots-redirects': ({ crossOriginUrl }) => `<main><h1>Redirect links</h1><ul>
      <li><a href="/v2/go-private">Go private</a></li>
      <li><a href="/v2/go-private-2">Go private twice</a></li>
      <li><a href="/v2/go-note">Go public note</a></li>
      <li><a href="/v2/go-insights">Go insights</a></li>
      <li><a href="/v2/cookie-hop">Go cookie hop</a></li>
    </ul>
    <button type="button" onclick="location.href='${crossOriginUrl}x/to-private'">Open partner page</button>
    <button type="button" onclick="window.open('${crossOriginUrl}x/to-private')">Open partner window</button></main>`,
  // Links to the two streamed responses below (not linked from anywhere else).
  '/v2/heavy-links': `<main><h1>Heavy links</h1><ul>
      <li><a href="/v2/big-download">Big download</a></li>
      <li><a href="/v2/slow-page">Slow page</a></li>
    </ul></main>`,
  // Without the cookie "seen=1" it sets it; with it, it redirects into /private/ (cookieGates).
  '/v2/cookie-check': `<main><h1>Cookie check</h1><a href="/v2/robots-redirects">Back to redirect links</a></main>`,
  // Non-GET requests to /v2/api/allowed-post (which tests put in mutatingAllowPatterns) get a 307
  // to /v2/api/sink, which is not allowlisted: once by fetch(), once as a form POST navigation.
  '/v2/post-redirects': `<main><h1>Post redirects</h1>
    <button type="button" onclick="fetch('/v2/api/allowed-post', { method: 'POST', body: 'x=1' })">Ping server</button>
    <button type="button" onclick="var f = document.createElement('form'); f.method = 'post'; f.action = '/v2/api/allowed-post'; document.body.appendChild(f); f.submit()">Ping server page</button>
    <button type="button" onclick="var f = document.createElement('form'); f.method = 'post'; f.action = '/v2/api/ok/c1'; document.body.appendChild(f); f.submit()">Ping chain page</button></main>`,
  '/private/report': `<main><h1>Private report</h1><p>Disallowed by robots.txt.</p>${toLinks}</main>`,
  '/private/js': `<main><h1>Private JS target</h1><p>Disallowed by robots.txt; reached only by script.</p>${toLinks}</main>`,
  // Served directly too; the crawler only ever reaches it by the pushState above, and must not keep it.
  '/private/soft': `<main><h1>Private notes</h1><p>Disallowed by robots.txt; reached by history.pushState.</p>${toLinks}</main>`,
  '/private/public-note': `<main><h1>Public note</h1><p>Allowed: the longer Allow rule overrides Disallow /private/.</p>${toLinks}</main>`,
  '/v2/search': ({ url }) => `<main><h1>Search</h1><a href="/v2/">Hub</a>
    <p id="results">Results for "${esc(url.searchParams.get('q') ?? '')}"</p></main>`,
  // No links, no nav and no landmark at all (collector-structure-facts expects landmarks: []).
  '/v2/dead-end': `<h1>Dead end</h1><p>Nothing to do here.</p>`,
  // No nav and one exit, into the route tests exclude.
  '/v2/legacy': `<main><h1>Legacy area</h1><p>This area is being retired.</p><a href="/v2/admin/old">Old admin</a></main>`,
  '/v2/admin/old': `<main><h1>Old admin</h1><p>Excluded from crawls by configuration.</p><a href="/v2/legacy">Back to legacy</a></main>`,
};

export const v2PolicyAssets: AssetRoutes = {
  '/private/pixel.svg': {
    type: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8"><rect width="8" height="8" fill="#888"/></svg>`,
  },
};

/**
 * 302 redirects (robots-txt-respect): allowed URLs whose chain ends in a path robots.txt disallows
 * (one hop and two hops), and one that ends on the allowed /private/public-note.
 */
export const v2PolicyRedirects: RedirectRoutes = {
  '/v2/go-private': '/private/report',
  '/v2/go-private-2': '/v2/go-private',
  '/v2/go-note': '/private/public-note',
  // Into a path on the default blockRequestPatterns ('/_vercel/insights'): never requested.
  '/v2/go-insights': '/_vercel/insights/view',
  '/v2/api/allowed-post': { status: 307, location: '/v2/api/sink' },
  // A method-dependent chain (tests allowlist /v2/api/ok/): POST c1 -> 307 c2 -> (POST only) 307 to
  // the non-allowlisted /v2/api/no/sink-c. A GET of c2 goes to the hub.
  '/v2/api/ok/c1': { status: 307, location: '/v2/api/ok/c2' },
  '/v2/api/ok/c2': { status: 302, location: '/v2/', post: { status: 307, location: '/v2/api/no/sink-c' } },
  '/v2/cookie-hop': '/v2/cookie-check',
};

/** Streamed responses (robots-txt-respect): navigations must stream, never be buffered in Node. */
export const v2PolicyStreams: StreamRoutes = {
  '/v2/big-download': { kind: 'attachment', bytes: 200 * 1024 * 1024 },
  '/v2/slow-page': {
    kind: 'html',
    head: '<!doctype html><html><head><title>Fixture /v2/slow-page</title></head><body><main><h1>Slow page</h1><a href="/v2/heavy-links">Back to heavy links</a>',
    parts: 8,
    intervalMs: 1000,
    tail: '</main></body></html>',
  },
};

export const cookieGates: CookieGates = {
  '/v2/cookie-check': { cookie: 'seen=1', location: '/private/by-cookie' },
};

/** Second-listener redirects whose Location is this path on the app origin (absolute). */
export const crossOriginRedirects: RedirectRoutes = {
  '/x/to-private': '/private/report',
};
