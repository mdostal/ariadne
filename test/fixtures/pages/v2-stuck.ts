// The /v2/stuck/ section (dead-page triage, 2026-12-03: a page that dies or wedges under the crawler).
// Nothing links here: crawls start at <fixture>/v2/stuck/ or <fixture>/v2/stuck/freezer, and
// <fixture>/v2/stuck/long-text is loaded on its own.
//
// /v2/stuck/: a hub with "Freezer" and "Calm". Tests kill the renderer at chosen points through the
// crawler's test hooks; "Calm" is an ordinary page.
//
// /v2/stuck/freezer: its "Freeze" button asks for /v2/stuck/froze (a GET the fixture answers 404; the
// request tells a test that the freeze is under way) and 100 ms later starts a script that never
// yields. The click itself is answered; every page call after it never is: the crawler's collect of
// the page the action led to is the step that never settles.
//
// /v2/stuck/long-text: one text node about 27,000 px tall at 1440 px wide (1,500 lines of 18 px), the
// shape of flayr's /docs/ai-assistants.md. Inside the crawler it shoots full page in a few seconds
// (review of the dead-page change, finding 3); tests force a full-page timeout to see the
// viewport-height shot that follows one.
//
// /v2/stuck/wedge-start: loads, and right after its load event starts a script that never yields: the
// run queue's version probe loads it as a start page, and its version read is never answered.
//
// /v2/stuck/grind?ms=<n>[&once=1] (review round 2, N1 and N3): a page whose renderer gets busy as soon as
// a screenshot starts. Playwright's `animations: 'disabled'` cancels its infinite CSS animation, and the
// page then loops on `animationcancel` for <n> ms (-1: for good). The full-page shot times out while the
// renderer is still busy, the case the viewport-height fallback exists for (flayr's 232 s grind). With
// once=1 it grinds only the first time in the browser context (localStorage), so the fresh page the
// crawler loads it in again after the timeout shoots normally.
//
// /v2/stuck/late-load (review round 2, N2): loads, but its `load` event waits for /v2/stuck/slow.png,
// which tests hold unanswered (fx.onRequest); without a test it is a 404 and `load` comes at once.
import type { HtmlRoutes } from './index.ts';

/** The /v2/stuck/grind body for its query (ms, once). */
function grind(url: URL): string {
  const ms = Number(url.searchParams.get('ms') ?? '-1');
  const once = url.searchParams.get('once') === '1';
  return `<main><h1>Grind</h1><p>A screenshot makes this page busy.</p><a href="/v2/stuck/calm">Calm</a>
    <div id="spin" style="width:20px;height:20px;background:#08c;animation:ariadne-spin 1s linear infinite"></div>
    <style>@keyframes ariadne-spin { from { transform: rotate(0deg) } to { transform: rotate(360deg) } }</style>
    <script>(function () {
      var ms = ${Number.isFinite(ms) ? ms : -1}, once = ${once};
      document.getElementById('spin').addEventListener('animationcancel', function () {
        if (once) { try { if (localStorage.getItem('ariadne-ground')) return; localStorage.setItem('ariadne-ground', '1'); } catch (e) {} }
        var end = ms < 0 ? Infinity : Date.now() + ms;
        while (Date.now() < end) {}
      });
    })();</script></main>`;
}

const hub = `<a href="/v2/stuck/">Stuck hub</a>`;
const LINE = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.';
/** 1,500 lines of 18 px monospace text, one text node: about 27,000 px. */
const longText = Array.from({ length: 1500 }, (_, i) => `${i + 1}. ${LINE}`).join('\n');

export const stuckPages: HtmlRoutes = {
  '/v2/stuck/': `<main><h1>Stuck hub</h1><nav aria-label="Stuck"><ul>
      <li><a href="/v2/stuck/freezer">Freezer</a></li>
      <li><a href="/v2/stuck/calm">Calm</a></li>
    </ul></nav></main>`,
  '/v2/stuck/freezer': `<main><h1>Freezer</h1><p>Pressing the button wedges the page for good.</p>${hub}
    <button type="button" onclick="fetch('/v2/stuck/froze'); setTimeout(function () { for (;;) {} }, 100)">Freeze</button></main>`,
  '/v2/stuck/calm': `<main><h1>Calm</h1><p>Nothing happens here.</p>${hub}</main>`,
  '/v2/stuck/wedge-start': `<main><h1>Wedged start</h1><p>Loads, then never answers again.</p>
    <script>addEventListener('load', function () { setTimeout(function () { for (;;) {} }, 0); });</script></main>`,
  '/v2/stuck/grind': ({ url }) => grind(url),
  '/v2/stuck/late-load': `<main><h1>Late load</h1><p>Its load event waits for a slow image.</p><a href="/v2/stuck/calm">Calm</a>
    <img src="/v2/stuck/slow.png" alt="slow" width="10" height="10"></main>`,
  '/v2/stuck/long-text': `<main><h1>Long text</h1><pre style="white-space:pre;margin:0;font:18px/18px monospace">${longText}</pre></main>`,
};
