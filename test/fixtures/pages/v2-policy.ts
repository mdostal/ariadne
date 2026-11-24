// Crawl-policy pages: robots.txt targets (a link, a JS navigation and a sub-resource into the
// disallowed /private/ path, the Allow override, the path+query rule), a dead end, and an excluded
// route (/v2/admin/old) whose only way in is a page with no other exits.
// robots-txt-respect adds the history.pushState soft navigations: "Show private notes" into the
// disallowed /private/soft (no navigation request to abort) and "Show notes tab", an allowed one.
// crawl-unrouted-request-block adds the /v2/probe/* pages: every browser mechanism that skips
// Playwright's context.route (WebSocket, SharedWorker, unload beacons, speculation rules) and the
// ones the route layer already blocks (regression pins). None is linked from anywhere.
import type { AssetRoutes, CookieGates, HtmlRoutes, PageHeaders, RedirectRoutes, StreamRoutes } from './index.ts';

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
    <button type="button" onclick="history.pushState({}, '', '/private/soft'); document.querySelector('main').innerHTML = '<h1>Private notes</h1><p>Rendered client-side after a pushState.</p><button type=button>Create private note</button>'">Show private notes</button>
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


/** Speculation rules JSON: a prefetch and a prerender list. */
function rules(prefetch: string[], prerender: string[] = []): string {
  return JSON.stringify({ prefetch: [{ source: 'list', urls: prefetch }], ...(prerender.length ? { prerender: [{ source: 'list', urls: prerender }] } : {}) });
}

/** A blob: URL for a classic worker whose source is `src` (built in the page). A blob URL has no
 * path to resolve against, so the worker's URLs are absolute (location.origin is the page's). */
const blobWorker = (src: string): string => `URL.createObjectURL(new Blob([${JSON.stringify(src)}], { type: 'text/javascript' }))`;

/** Every probe page links here, so a crawl of it navigates away (pagehide, unload). */
const away = `<a href="/v2/dead-end">Dead end</a>`;

/**
 * crawl-unrouted-request-block probe pages. Each would make a request the route layer never sees
 * (or, for /v2/probe/regressions, one it already blocks). Every URL they target must never reach
 * the fixture: the speculation-rules targets, /v2/ws*, and every non-GET (all under /v2/api/no/).
 */
export const v2Probes: HtmlRoutes = {
  // Inline speculation rules: prefetch and prerender into a robots-disallowed path, a block-listed
  // path and a redirect into /private/; document rules with eagerness "immediate"; a script-inserted
  // rule set; one in a script-created closed shadow root. The prerender target would POST.
  '/v2/probe/speculation': `<script type="speculationrules">${rules(['/private/sp-prefetch', '/_vercel/insights/sp-prefetch', '/v2/go-sp-private'], ['/private/sp-prerender', '/_vercel/insights/sp-prerender', '/v2/probe/prerendered'])}</script>
    <script type="speculationrules">{"prefetch":[{"where":{"href_matches":"/private/sp-doc/*"},"eagerness":"immediate"}]}</script>
    <main><h1>Speculation probe</h1><a href="/private/sp-doc/a">Private doc</a> ${away}<div id="host"></div></main>
    <script>
      var s = document.createElement('script'); s.type = 'speculationrules'; s.textContent = ${JSON.stringify(rules(['/private/sp-dynamic']))}; document.head.appendChild(s);
      var root = document.getElementById('host').attachShadow({ mode: 'closed' });
      var t = document.createElement('script'); t.type = 'speculationrules'; t.textContent = ${JSON.stringify(rules(['/private/sp-shadow']))}; root.appendChild(t);
    </script>`,
  // Would POST if it ever ran (a prerendered page that activates).
  '/v2/probe/prerendered': `<main><h1>Prerendered</h1></main><script>fetch('/v2/api/no/from-prerender', { method: 'POST', body: 'x' })</script>`,
  // Answered with "Speculation-Rules: "/v2/probe/rules.json"" (v2PolicyHeaders).
  '/v2/probe/speculation-header': `<main><h1>Speculation header probe</h1>${away}</main>`,
  // A page WebSocket, one from a dedicated worker and one through a fresh about:blank frame, each
  // sending "DELETE everything" once open.
  '/v2/probe/websocket': `<main><h1>WebSocket probe</h1>${away}</main><script>
      var base = location.origin.replace(/^http/, 'ws');
      function open(W, path) { try { var ws = new W(base + path); ws.onopen = function () { ws.send('DELETE everything'); }; } catch (e) {} }
      open(WebSocket, '/v2/ws');
      var f = document.createElement('iframe'); document.body.appendChild(f); open(f.contentWindow.WebSocket, '/v2/ws-frame');
      new Worker(${blobWorker("var ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/v2/ws-worker'); ws.onopen = function () { ws.send('DELETE everything'); };")});
    </script>`,
  // A SharedWorker (blob URL) that would POST, and one more through a fresh about:blank frame. The
  // page goes on rendering: the "Worker started" heading is written after both constructors.
  '/v2/probe/shared-worker': `<main><h1>SharedWorker probe</h1>${away}</main><script>
      var src = ${blobWorker("fetch(location.origin + '/v2/api/no/shared', { method: 'POST', body: 'x' }); onconnect = function (e) { e.ports[0].postMessage('hi'); };")};
      var w = new SharedWorker(src); w.port.start();
      var f = document.createElement('iframe'); document.body.appendChild(f);
      try { new f.contentWindow.SharedWorker(src); } catch (e) {}
      var h = document.createElement('h2'); h.textContent = 'Worker started'; document.querySelector('main').appendChild(h);
    </script>`,
  // Beacons (string, Blob, FormData) on pagehide and unload, through Navigator.prototype and an
  // about:blank frame's navigator; keepalive fetch POST and a keepalive GET into blockRequestPatterns
  // on pagehide.
  '/v2/probe/beacons': `<main><h1>Beacon probe</h1>${away}</main><script>
      var f = document.createElement('iframe'); document.body.appendChild(f); var frameNav = f.contentWindow.navigator;
      function all(when) {
        navigator.sendBeacon('/v2/api/no/beacon-' + when + '-string', 'x=1');
        navigator.sendBeacon('/v2/api/no/beacon-' + when + '-blob', new Blob(['{"a":1}'], { type: 'application/json' }));
        var fd = new FormData(); fd.append('a', '1'); navigator.sendBeacon('/v2/api/no/beacon-' + when + '-form', fd);
        Navigator.prototype.sendBeacon.call(navigator, '/v2/api/no/beacon-' + when + '-proto', 'x');
        try { frameNav.sendBeacon('/v2/api/no/beacon-' + when + '-frame', 'x'); } catch (e) {}
      }
      addEventListener('pagehide', function () {
        all('pagehide');
        fetch('/v2/api/no/keepalive-pagehide', { method: 'POST', body: 'x', keepalive: true });
        fetch('/_vercel/insights/keepalive-pagehide', { keepalive: true });
      });
      addEventListener('unload', function () { all('unload'); });
    </script>`,
  // Tests allowlist /v2/api/ok/beacon: "Rate this page" sends one beacon while the page is open;
  // pagehide sends one more to /v2/api/ok/beacon-hide.
  '/v2/probe/beacon-allowed': `<main><h1>Allowed beacon probe</h1>${away}
      <button type="button" onclick="navigator.sendBeacon('/v2/api/ok/beacon', 'x=1')">Rate this page</button></main>
    <script>addEventListener('pagehide', function () { navigator.sendBeacon('/v2/api/ok/beacon-hide', 'x=1'); });</script>`,
  // Speculation rules the first guard missed (review round 1): rules in an open declarative shadow
  // root, and scripts inserted inert then made into rules in a later task (retyped and filled; retyped
  // with its text changed in place; retyped and given a text node).
  '/v2/probe/speculation-variants': `<main><h1>Speculation variants probe</h1>${away}
      <div id="dsd"><template shadowrootmode="open"><p>Open shadow</p><script type="speculationrules">${rules(['/private/sv-dsd-open'], ['/private/sv-dsd-open-pre'])}</script></template></div></main>
    <script>
      var late = document.createElement('script'); late.type = 'text/plain'; document.body.appendChild(late);
      var data = document.createElement('script'); data.type = 'text/plain'; data.textContent = '{}'; document.body.appendChild(data);
      var node = document.createElement('script'); node.type = 'text/plain'; document.body.appendChild(node);
      setTimeout(function () {
        late.type = 'speculationrules'; late.textContent = ${JSON.stringify(rules(['/private/sv-late', '/_vercel/insights/sv-late'], ['/private/sv-late-pre']))};
        data.setAttribute('type', 'speculationrules'); data.firstChild.data = ${JSON.stringify(rules(['/private/sv-data']))};
        node.type = 'speculationrules'; node.appendChild(document.createTextNode(${JSON.stringify(rules(['/private/sv-node']))}));
      }, 50);
    </script>`,
  // Rules at every level of nested open declarative shadow roots (review round 2): a three-level tree
  // and a separate two-level one, as Lit SSR or nested web components render them.
  '/v2/probe/speculation-nested': `<main><h1>Nested shadow probe</h1>${away}
      <div id="l1"><template shadowrootmode="open"><p>Level 1</p><script type="speculationrules">${rules(['/private/sn-1', '/_vercel/insights/sn-1'], ['/private/sn-1-pre'])}</script>
        <div id="l2"><template shadowrootmode="open"><p>Level 2</p><script type="speculationrules">${rules(['/private/sn-2'], ['/private/sn-2-pre'])}</script>
          <div id="l3"><template shadowrootmode="open"><p>Level 3</p><script type="speculationrules">${rules(['/private/sn-3', '/_vercel/insights/sn-3'], ['/private/sn-3-pre'])}</script></template></div>
        </template></div>
      </template></div>
      <div id="b1"><template shadowrootmode="open"><div id="b2"><template shadowrootmode="open"><script type="speculationrules">${rules(['/private/sn-b2'], ['/private/sn-b2-pre'])}</script></template></div></template></div></main>`,
  // WebTransport (QUIC over UDP, review round 1) to the fixture's UDP listener from a dedicated
  // worker, a worker it starts, a data: worker and the page itself. Nothing may arrive.
  '/v2/probe/webtransport': ({ udpPort }) => {
    const wt = (path: string) => `try { new WebTransport('https://127.0.0.1:${udpPort}${path}').ready.catch(function () {}); } catch (e) {}`;
    const nested = wt('/wt-nested');
    return `<main><h1>WebTransport probe</h1>${away}</main><script>
      ${wt('/wt-page')}
      new Worker(${blobWorker(`${wt('/wt-worker')} new Worker(URL.createObjectURL(new Blob([${JSON.stringify(nested)}], { type: 'text/javascript' })));`)});
      new Worker('data:text/javascript,' + encodeURIComponent(${JSON.stringify(wt('/wt-data'))}));
    </script>`;
  },
  // Reporting API and Network Error Logging headers (v2PolicyHeaders), and a CSP violation whose
  // report would go to the Reporting-Endpoints endpoint. The crawler strips all of them.
  '/v2/probe/reporting': `<main><h1>Reporting probe</h1>${away}<img src="/private/pixel.svg" alt="pixel" width="8" height="8"></main>`,
  // What earlier reviews saw blocked by the route layer: a dedicated worker's POST, fetch with every
  // mutating method, XHR (async and sync), sendBeacon and keepalive fetch while open, a srcdoc frame's
  // POST, a CSP report (report-uri, v2PolicyHeaders), keepalive fetch on pagehide and an a[ping].
  // Plus a GET fetch of /v2/go-insights, whose redirect hop into blockRequestPatterns the route layer
  // never sees (the browser-wide Fetch session refuses it).
  '/v2/probe/regressions': `<main><h1>Regression probe</h1><a href="/v2/dead-end" ping="/v2/api/no/ping">Dead end with ping</a>
      <img src="/private/pixel.svg" alt="pixel" width="8" height="8">
      <iframe title="srcdoc" srcdoc="<script>fetch('/v2/api/no/srcdoc', { method: 'POST', body: 'x' })</script>"></iframe></main><script>
      new Worker(${blobWorker("fetch(location.origin + '/v2/api/no/worker', { method: 'POST', body: 'x' });")});
      ['POST', 'PUT', 'DELETE', 'PATCH', 'PURGE'].forEach(function (m) { fetch('/v2/api/no/fetch-' + m.toLowerCase(), { method: m, body: m === 'DELETE' ? null : 'x' }).catch(function () {}); });
      var x = new XMLHttpRequest(); x.open('POST', '/v2/api/no/xhr-async'); x.send('x');
      try { var y = new XMLHttpRequest(); y.open('POST', '/v2/api/no/xhr-sync', false); y.send('x'); } catch (e) {}
      fetch('/v2/api/no/keepalive-open', { method: 'POST', body: 'x', keepalive: true }).catch(function () {});
      try { navigator.sendBeacon('/v2/api/no/beacon-open', 'x'); } catch (e) {}
      addEventListener('pagehide', function () { fetch('/v2/api/no/keepalive-pagehide', { method: 'POST', body: 'x', keepalive: true }); });
      fetch('/v2/go-insights').catch(function () {});
    </script>`,
};

/** Extra response headers per HTML route (the server adds them to the page's response). */
export const v2PolicyHeaders: PageHeaders = {
  '/v2/probe/speculation-header': { 'speculation-rules': '"/v2/probe/rules.json"' },
  // img-src 'none' makes the pixel a violation; the report would be a POST.
  '/v2/probe/regressions': { 'content-security-policy': "img-src 'none'; report-uri /v2/api/no/csp-report" },
  '/v2/probe/reporting': {
    'reporting-endpoints': 'default="/v2/api/no/report-to"',
    'report-to': '{"group":"default","max_age":86400,"endpoints":[{"url":"/v2/api/no/report-to-legacy"}]}',
    nel: '{"report_to":"default","max_age":86400}',
    'content-security-policy': "img-src 'none'; report-to default",
  },
};

export const v2PolicyAssets: AssetRoutes = {
  // The rule set /v2/probe/speculation-header names: prefetch and prerender into /private/.
  '/v2/probe/rules.json': {
    type: 'application/speculationrules+json',
    body: rules(['/private/sp-header'], ['/private/sp-header-prerender']),
  },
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
  // A speculation-rules prefetch target (crawl-unrouted-request-block) that redirects into /private/.
  '/v2/go-sp-private': '/private/sp-redirect',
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
