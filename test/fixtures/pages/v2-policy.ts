// Crawl-policy pages: robots.txt targets (a link, a JS navigation and a sub-resource into the
// disallowed /private/ path, the Allow override, the path+query rule), a dead end, and an excluded
// route (/v2/admin/old) whose only way in is a page with no other exits.
// The history.pushState soft navigation is NOT planted here: robots-txt-respect owns it.
import type { AssetRoutes, HtmlRoutes } from './index.ts';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const toLinks = `<a href="/v2/robots-links">Back to policy links</a>`;

export const v2Policy: HtmlRoutes = {
  // "Open private page" (not "... report": 'report' is an action pattern, so the button would never
  // be pressed and the JS navigation never tried).
  '/v2/robots-links': `<main><h1>Crawler policy links</h1><a href="/v2/">Hub</a>
    <ul>
      <li><a href="/private/report">Private report</a></li>
      <li><a href="/private/public-note">Public note</a></li>
      <li><a href="/v2/search?draft=1">Draft search</a></li>
      <li><a href="/v2/search?q=ok">Search ok</a></li>
    </ul>
    <button type="button" onclick="location.href='/private/js'">Open private page</button>
    <img src="/private/pixel.svg" alt="pixel" width="8" height="8"></main>`,
  '/private/report': `<main><h1>Private report</h1><p>Disallowed by robots.txt.</p>${toLinks}</main>`,
  '/private/js': `<main><h1>Private JS target</h1><p>Disallowed by robots.txt; reached only by script.</p>${toLinks}</main>`,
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
