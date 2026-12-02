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
//
// /v2/reload/swap/ (review of t-056): pages whose control at one place differs from build to build.
// On fixture-1 the link #act is "Open report"; on any other build the same place (same CSS path, same
// role) holds "Delete account", a link to /v2/reload/swap/delete-account, which must never be
// requested. Fifteen in-page links keep the two builds' pages near-duplicates, so the state is still
// recognised after a redeploy. Three hubs, none linking to another:
// - /v2/reload/swap/ -> "Panel", which also reloads itself once like "Once" above: with the build
//   changed as it reloads, the action the reload interrupted is tried again on the new build;
// - /v2/reload/swap/quiet/ -> "Quiet panel", the same page without the reload: with the build changed
//   as its report is asked for, the start-page version check moves the page and the action is
//   performed a second time on the new build (the t-044 rule);
// - /v2/reload/swap/drawer/ -> "Drawer", whose button #more is "Show details" on fixture-1 (it reveals
//   a link; that view has no URL of its own, so it is only reached by pressing the button again) and
//   "Delete account" on any other build, where a press would GET /v2/reload/swap/delete-account.
// Two more, for labels that hold a number (planner ruling on the name rule):
// - /v2/reload/swap/mail/: "Mailbox", whose link #inbox is "Inbox (n)" with n counting up every 50 ms:
//   the label a crawler collected is never the label it presses;
// - /v2/reload/swap/tray/ -> "Tray", whose button #box reveals a link (a view reached by replay only)
//   and is "Inbox (3)" on fixture-1, "Inbox (12)" on fixture-2 and "Drafts (3)" on any other build.
import type { HtmlBody, HtmlRoutes } from './index.ts';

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

/** Fifteen links that only scroll: never candidates, but part of the page's signature (their names differ by more than a number). */
const SECTIONS = ['Overview', 'Usage', 'Members', 'Roles', 'Audit', 'Alerts', 'Exports', 'Imports', 'Webhooks', 'Tokens', 'Domains', 'Branding', 'Locale', 'Support', 'Changelog'];
const contents = `<nav aria-label="Contents">${SECTIONS.map((name) => `<a href="#${name.toLowerCase()}">${name}</a>`).join(' ')}</nav>`;
/** The planted target: a GET of it means the control that became "Delete account" was pressed. */
export const SWAP_DELETE_PATH = '/v2/reload/swap/delete-account';
/** The link at #act: "Open report" on fixture-1, "Delete account" on every other build. */
const act = (appVersion: string | null): string =>
  appVersion === 'fixture-1' ? `<a id="act" href="/v2/reload/swap/report">Open report</a>` : `<a id="act" href="${SWAP_DELETE_PATH}">Delete account</a>`;
const panel = (title: string, back: string, script: string): HtmlBody =>
  ({ appVersion }) => `<main><h1>${title}</h1>${back} ${act(appVersion)}${contents}</main>${script}`;
/** The button at #more: "Show details" on fixture-1 (reveals a link), "Delete account" on every other build (a press GETs the planted target). */
const more = (appVersion: string | null): string =>
  appVersion === 'fixture-1'
    ? `<button id="more" type="button" onclick="document.getElementById('extra').hidden = false">Show details</button><p id="extra" hidden><a href="/v2/reload/swap/drawer/inner">Inner page</a></p>`
    : `<button id="more" type="button" onclick="fetch('${SWAP_DELETE_PATH}')">Delete account</button>`;

/** The button at #box: it reveals a link on every build; only its label differs. */
const box = (appVersion: string | null): string =>
  `<button id="box" type="button" onclick="document.getElementById('mail').hidden = false">${appVersion === 'fixture-1' ? 'Inbox (3)' : appVersion === 'fixture-2' ? 'Inbox (12)' : 'Drafts (3)'}</button>` +
  `<p id="mail" hidden><a href="/v2/reload/swap/tray/inner">Newest message</a></p>`;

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
  '/v2/reload/swap/': `<main><h1>Swap hub</h1><a href="/v2/reload/swap/panel">Panel</a></main>`,
  '/v2/reload/swap/panel': panel('Panel', `<a href="/v2/reload/swap/">Swap hub</a>`, reloadAfterVersionRead(2, 1)),
  '/v2/reload/swap/report': `<main><h1>Report</h1><p>What "Open report" leads to.</p></main>`,
  [SWAP_DELETE_PATH]: `<main><h1>Account deleted</h1><p>Planted: never requested by a crawl.</p></main>`,
  '/v2/reload/swap/quiet/': `<main><h1>Quiet hub</h1><a href="/v2/reload/swap/quiet/panel">Quiet panel</a></main>`,
  '/v2/reload/swap/quiet/panel': panel('Quiet panel', `<a href="/v2/reload/swap/quiet/">Quiet hub</a>`, ''),
  '/v2/reload/swap/drawer/': `<main><h1>Drawer hub</h1><a href="/v2/reload/swap/drawer/page">Drawer</a></main>`,
  '/v2/reload/swap/drawer/page': ({ appVersion }) => `<main><h1>Drawer</h1><a href="/v2/reload/swap/drawer/">Drawer hub</a> ${more(appVersion)}${contents}</main>`,
  '/v2/reload/swap/drawer/inner': `<main><h1>Inner page</h1><p>Behind the drawer.</p></main>`,
  '/v2/reload/swap/mail/': `<main><h1>Mailbox</h1><a id="inbox" href="/v2/reload/swap/mail/list">Inbox (<span id="n">3</span>)</a></main>
    <script>setInterval(function () { var n = document.getElementById('n'); n.textContent = String(Number(n.textContent) + 1); }, 50);</script>`,
  '/v2/reload/swap/mail/list': `<main><h1>Message list</h1><p>What "Inbox" leads to.</p></main>`,
  '/v2/reload/swap/tray/': `<main><h1>Tray hub</h1><a href="/v2/reload/swap/tray/page">Tray</a></main>`,
  '/v2/reload/swap/tray/page': ({ appVersion }) => `<main><h1>Tray</h1><a href="/v2/reload/swap/tray/">Tray hub</a> ${box(appVersion)}${contents}</main>`,
  '/v2/reload/swap/tray/inner': `<main><h1>Message</h1><p>Behind the tray.</p></main>`,
};
