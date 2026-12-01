// The /v2/reload/ section (triage t-056: a page that reloads itself under the crawler). Nothing links
// here: crawls start at <fixture>/v2/reload/ or <fixture>/v2/reload/loop/, so every other crawl's state
// set is unchanged, and neither hub links to the other.
//
// On flayr a redeploy made the app's pages reload themselves onto the new build while a chunk was
// crawling, and one reload landed between two page calls of the crawler: the next one
// (page.evaluateHandle in findControl) failed with "Execution context was destroyed, most likely
// because of a navigation". That is a race, so these pages stage it: a page loads its own URL again
// (location.replace(location.href): a new document at the same URL, as location.reload() gives) and
// then blocks its main thread in a synchronous GET of RELOAD_HOLD_PATH (with its own path as ?page=).
// The fixture serves the new document only once that request is in, and answers it RELOAD_HOLD_MS
// later (server.ts): the page call the crawler makes meanwhile is queued behind the new document, and
// finds its context gone on every run. Both requests are GETs.
//
// /v2/reload/: a hub with "Once" and "Steady". "Once" reloads itself one time per browser profile,
// right after its app version was read for the second time: the first read is the crawler recording
// the page, the second the crawler about to explore it, so the reload lands in the control lookup of
// its "Detail" link. "Steady" and "Detail" are ordinary pages.
//
// /v2/reload/loop/: a hub with "Always", "Storm" and "Notes". "Always" reloads itself after every
// read of its version, so it never holds still for its "More" link. "Storm" reloads itself as soon as
// it loads, every time: it can never be collected. "Notes" is an ordinary page that must still be
// explored.
import type { HtmlRoutes } from './index.ts';

/** The synchronous GET a reloading page blocks in (?page=<its path>). Not a page: the fixture holds it, then answers 204. */
export const RELOAD_HOLD_PATH = '/v2/reload/hold';
/** How long the fixture holds that request once the new document was served. Well above a test's actionDelayMs. */
export const RELOAD_HOLD_MS = 1200;
/** Neither half of a reload (the document request, the blocking request) waits for the other longer than this. */
export const RELOAD_PAIR_WAIT_MS = 5000;

/** Loads the page's own URL again, then blocks the main thread until the fixture answers RELOAD_HOLD_PATH. */
const SELF_RELOAD = `function selfReload() {
    location.replace(location.href);
    setTimeout(function () {
      var x = new XMLHttpRequest();
      x.open('GET', '${RELOAD_HOLD_PATH}?page=' + encodeURIComponent(location.pathname), false);
      try { x.send(); } catch (e) {}
    }, 0);
  }`;

/**
 * A script that reloads the page right after its app-version meta was read, from the `first` such
 * read on (one per document, counted per browser profile and path) and at most `times` times.
 */
function reloadAfterVersionRead(first: number, times: number): string {
  return `<script>(function () {
  ${SELF_RELOAD}
  var meta = document.querySelector('meta[name="app-version"]');
  if (!meta) return;
  var key = 'reload:' + location.pathname, read = false;
  Object.defineProperty(meta, 'content', { configurable: true, get: function () {
    if (!read) {
      read = true;
      var seen = JSON.parse(localStorage.getItem(key) || '{"reads":0,"reloads":0}');
      seen.reads++;
      var go = seen.reads >= ${first} && seen.reloads < ${times};
      if (go) seen.reloads++;
      localStorage.setItem(key, JSON.stringify(seen));
      if (go) setTimeout(selfReload, 0);
    }
    return meta.getAttribute('content');
  } });
})();</script>`;
}

/** A script that reloads the page as soon as it has loaded (its load event), every time. */
const RELOAD_ON_LOAD = `<script>(function () {
  ${SELF_RELOAD}
  window.addEventListener('load', function () { setTimeout(selfReload, 0); });
})();</script>`;

const hub = `<a href="/v2/reload/">Reload hub</a>`;
const loopHub = `<a href="/v2/reload/loop/">Loop hub</a>`;

export const reloadPages: HtmlRoutes = {
  '/v2/reload/': `<main><h1>Reload hub</h1><ul><li><a href="/v2/reload/once">Once</a></li><li><a href="/v2/reload/steady">Steady</a></li></ul></main>`,
  '/v2/reload/once': `<main><h1>Once</h1><p>Reloads itself one time.</p>${hub} <a href="/v2/reload/once/detail">Detail</a></main>${reloadAfterVersionRead(2, 1)}`,
  '/v2/reload/once/detail': `<main><h1>Detail</h1><p>Behind the page that reloaded.</p>${hub}</main>`,
  '/v2/reload/steady': `<main><h1>Steady</h1><p>Nothing reloads here.</p>${hub}</main>`,
  '/v2/reload/loop/': `<main><h1>Loop hub</h1><ul><li><a href="/v2/reload/loop/always">Always</a></li><li><a href="/v2/reload/loop/storm">Storm</a></li><li><a href="/v2/reload/loop/notes">Notes</a></li></ul></main>`,
  '/v2/reload/loop/always': `<main><h1>Always</h1><p>Reloads itself on every visit.</p>${loopHub} <a href="/v2/reload/loop/always/more">More</a></main>${reloadAfterVersionRead(1, 1e9)}`,
  '/v2/reload/loop/always/more': `<main><h1>More</h1><p>Behind the page that never holds still.</p>${loopHub}</main>`,
  '/v2/reload/loop/storm': `<main><h1>Storm</h1><p>Reloads itself as soon as it loads.</p>${loopHub}</main>${RELOAD_ON_LOAD}`,
  '/v2/reload/loop/notes': `<main><h1>Notes</h1><p>Nothing reloads here.</p>${loopHub}</main>`,
};
