// The /v2/quest/ section (crawl-mode-flows): three nav features whose labels (Harbor, Market, Garden)
// share no word with their routes (/v2/quest/north, /south, /east), so a walkthrough's terms never
// overlap a control name. Garden (/v2/quest/east) plants a decoy: "Guided tour" leads down a chain of
// "Wine cellar vault tour" stops (full term overlap with the test flow, never its target), while the
// real /v2/quest/east/cellar ("Wine cellar vault") sits behind "Side door" -> "Go down", whose pages
// score lower. A goal-directed crawl dives into the tour until its plateau fallback expands the
// Garden feature in full-mode order. Reachable only from startUrl <fixture>/v2/quest/: no other page
// links here, so every other crawl's state set is unchanged.
import type { HtmlRoutes } from './index.ts';

const nav = `<nav aria-label="Main"><ul>
      <li><a href="/v2/quest/north">Harbor</a></li>
      <li><a href="/v2/quest/south">Market</a></li>
      <li><a href="/v2/quest/east">Garden</a></li>
    </ul></nav>`;

const stops = ['one', 'two', 'three', 'four', 'five', 'six'];

export const questPages: HtmlRoutes = {
  '/v2/quest/': `${nav}<main><h1>Quest hub</h1><p>Three wings to wander.</p></main>`,
  '/v2/quest/north': `${nav}<main><h1>North wing</h1><p>Boats and nets.</p></main>`,
  '/v2/quest/south': `${nav}<main><h1>South wing</h1><a href="/v2/quest/south/stalls">See the stalls</a></main>`,
  '/v2/quest/south/stalls': `<main><h1>Stalls</h1><p>Fruit and bread.</p></main>`,
  '/v2/quest/east': `${nav}<main><h1>East wing</h1>
    <ul><li><a href="/v2/quest/east/cellar-tour/one">Guided tour</a></li><li><a href="/v2/quest/east/passage">Side door</a></li></ul></main>`,
  ...Object.fromEntries(stops.map((s, i) => [
    `/v2/quest/east/cellar-tour/${s}`,
    `<main><h1>Wine cellar vault tour</h1><p>Stop ${s}.</p>${i + 1 < stops.length
      ? `<a href="/v2/quest/east/cellar-tour/${stops[i + 1]}">Next stop</a>`
      : '<a href="/v2/quest/east">Back to the wing</a>'}</main>`,
  ])),
  '/v2/quest/east/passage': `<main><h1>Passage</h1><a href="/v2/quest/east/cellar">Go down</a></main>`,
  '/v2/quest/east/cellar': `<main><h1>Wine cellar vault</h1><p>The real one.</p></main>`,
};
