// The /v2/hang/ section (triage t-042: crawler page timeouts). Nothing links here: crawls start at
// <fixture>/v2/hang/, <fixture>/v2/hang/shot/, <fixture>/v2/hang/deep/ or <fixture>/v2/hang/pair/, so
// every other crawl's state set is unchanged, and none of the four links to another.
//
// /v2/hang/: a hub whose "Docs" page loads the first time and hangs on every later request (a slow
// page.goto on a revisit), whose "Flaky" page hangs on exactly its next two requests and then answers
// again (its entry URL times out twice, the click replay works), and a link that never loads. "Guide"
// and "Notes" are ordinary pages that must still be explored after those failures.
//
// /v2/hang/shot/: the cause on flayr. "Long read" is a plain text page about 65,000 px tall: its
// full-page capture takes many seconds, and a page.screenshot that times out leaves that capture
// running in the renderer, so the same page's next navigation waits for it. "Short read" is an
// ordinary page.
//
// /v2/hang/deep/ (final review of t-042, F1): a section three levels deep, Section A -> Level B ->
// Level C, beside a healthy branch four levels deep (Healthy -> Step one -> Step two -> Step three).
// The pages are ordinary; a test makes the section hang with fx.hangUnder = '/v2/hang/deep/a' once it
// is recorded, so reaching Level C times out on its own URL, its parent's and its grandparent's while
// the start page and the healthy branch still answer. In frontier order Level C comes before Step two.
//
// /v2/hang/pair/ (F3): a hub with two pages, "One" and "Two", that both load once and hang on every
// later request: at the end of the crawl they are the only states queued, both waiting to be retried.
import type { HangRoutes, HtmlRoutes } from './index.ts';

const hub = `<a href="/v2/hang/">Hang hub</a>`;
const shotHub = `<a href="/v2/hang/shot/">Reading list</a>`;

const deepHub = `<a href="/v2/hang/deep/">Deep hub</a>`;

const LINE = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';
/** About 3,600 lines of 18 px text: roughly 65,000 px at 1440 px wide. */
const longText = Array.from({ length: 3600 }, (_, i) => `${i + 1}. ${LINE}`).join('\n');

export const hangPages: HtmlRoutes = {
  '/v2/hang/': `<main><h1>Hang hub</h1><nav aria-label="Hang"><ul>
      <li><a href="/v2/hang/docs">Docs</a></li>
      <li><a href="/v2/hang/flaky">Flaky</a></li>
      <li><a href="/v2/hang/guide">Guide</a></li>
      <li><a href="/v2/hang/notes">Notes</a></li>
      <li><a href="/v2/hang/never">Never loads</a></li>
    </ul></nav></main>`,
  '/v2/hang/guide': `<main><h1>Guide</h1><p>Read on.</p>${hub} <a href="/v2/hang/guide/part-2">Part two</a></main>`,
  '/v2/hang/guide/part-2': `<main><h1>Guide part two</h1>${hub}</main>`,
  '/v2/hang/notes': `<main><h1>Notes</h1><p>Nothing hangs here.</p>${hub}</main>`,
  '/v2/hang/shot/': `<main><h1>Reading list</h1><ul><li><a href="/v2/hang/shot/long">Long read</a></li><li><a href="/v2/hang/shot/short">Short read</a></li></ul></main>`,
  '/v2/hang/shot/long': `<main><h1>Long read</h1>${shotHub}<pre style="white-space:pre-wrap;font:18px/18px monospace;margin:0">${longText}</pre></main>`,
  '/v2/hang/shot/short': `<main><h1>Short read</h1><p>One paragraph.</p>${shotHub}</main>`,
  '/v2/hang/deep/': `<main><h1>Deep hub</h1><ul><li><a href="/v2/hang/deep/a">Section A</a></li><li><a href="/v2/hang/deep/ok">Healthy</a></li></ul></main>`,
  '/v2/hang/deep/a': `<main><h1>Section A</h1>${deepHub} <a href="/v2/hang/deep/a/b">Level B</a></main>`,
  '/v2/hang/deep/a/b': `<main><h1>Level B</h1>${deepHub} <a href="/v2/hang/deep/a/b/c">Level C</a></main>`,
  '/v2/hang/deep/a/b/c': `<main><h1>Level C</h1><p>Three levels into the section.</p>${deepHub}</main>`,
  '/v2/hang/deep/ok': `<main><h1>Healthy</h1>${deepHub} <a href="/v2/hang/deep/ok/one">Step one</a></main>`,
  '/v2/hang/deep/ok/one': `<main><h1>Step one</h1>${deepHub} <a href="/v2/hang/deep/ok/one/two">Step two</a></main>`,
  '/v2/hang/deep/ok/one/two': `<main><h1>Step two</h1>${deepHub} <a href="/v2/hang/deep/ok/one/two/three">Step three</a></main>`,
  '/v2/hang/deep/ok/one/two/three': `<main><h1>Step three</h1><p>The end of the healthy branch.</p>${deepHub}</main>`,
  '/v2/hang/pair/': `<main><h1>Pair hub</h1><ul><li><a href="/v2/hang/pair/one">One</a></li><li><a href="/v2/hang/pair/two">Two</a></li></ul></main>`,
};

/** Routes that answer their first `served` requests (and from `answersFrom` on) and hold the others open, never answering. */
export const hangRoutes: HangRoutes = {
  '/v2/hang/docs': { served: 1, body: `<main><h1>Docs</h1><p>Loads once, then hangs.</p>${hub}</main>` },
  '/v2/hang/flaky': { served: 1, answersFrom: 3, body: `<main><h1>Flaky</h1><p>Hangs twice, then loads again.</p>${hub}</main>` },
  '/v2/hang/never': { served: 0, body: null },
  '/v2/hang/pair/one': { served: 1, body: `<main><h1>One</h1><p>Loads once, then hangs.</p><a href="/v2/hang/pair/">Pair hub</a></main>` },
  '/v2/hang/pair/two': { served: 1, body: `<main><h1>Two</h1><p>Loads once, then hangs.</p><a href="/v2/hang/pair/">Pair hub</a></main>` },
};
