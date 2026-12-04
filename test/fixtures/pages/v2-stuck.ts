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
import type { HtmlRoutes } from './index.ts';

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
  '/v2/stuck/long-text': `<main><h1>Long text</h1><pre style="white-space:pre;margin:0;font:18px/18px monospace">${longText}</pre></main>`,
};
