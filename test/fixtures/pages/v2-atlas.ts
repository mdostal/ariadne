// The /v2/atlas/ section (flow-suggester): a hub whose nav "Main" leads to seven regions. Five regions
// (north, south, east, west, centre) each hold four places; two (harbor, st*r) are leaves. A
// breadth-first crawl records 28 states, so the suggester's betweenness pass runs once at 25 new
// states and once at the crawl end. When it runs at 25, the hub (the highest betweenness: every
// region-to-region path crosses it) still has two unexplored entries in another route prefix: harbor,
// which becomes a betweenness-entry suggestion, and st*r, whose route holds '*' and is skipped (SEC
// MOD-9). The hub's "New region" and every place's "Add pin" are form submits (the verb and
// form-submit rules): mapped, never pressed, so neither POST is ever sent. Reachable only from
// startUrl <fixture>/v2/atlas/: no other page links here, so every other crawl's state set is unchanged.
import type { HtmlRoutes } from './index.ts';

/** Region slug -> its label. The two leaves come last, in nav order. */
export const ATLAS_REGIONS: Record<string, string> = {
  north: 'North', south: 'South', east: 'East', west: 'West', centre: 'Centre', harbor: 'Harbor', 'st*r': 'Star',
};
export const ATLAS_LEAVES = ['harbor', 'st*r'];
export const ATLAS_PLACES = ['alpha', 'beta', 'gamma', 'delta'];

const nav = `<nav aria-label="Main"><ul>${Object.entries(ATLAS_REGIONS).map(([slug, label]) => `<li><a href="/v2/atlas/${slug}">${label}</a></li>`).join('')}</ul></nav>`;

export const atlasPages: HtmlRoutes = {
  '/v2/atlas/': `${nav}<main><h1>Atlas hub</h1>
    <form method="post" action="/v2/atlas/regions"><button type="submit">New region</button></form></main>`,
  ...Object.fromEntries(Object.entries(ATLAS_REGIONS).flatMap(([slug, label]) => {
    const places = ATLAS_LEAVES.includes(slug) ? [] : ATLAS_PLACES;
    const region: [string, string] = [`/v2/atlas/${slug}`, `<main><h1>${label} region</h1><a href="/v2/atlas/">Atlas hub</a>
    <ul>${places.map((p) => `<li><a href="/v2/atlas/${slug}/${p}">${label} ${p}</a></li>`).join('')}</ul></main>`];
    return [region, ...places.map((p): [string, string] => [`/v2/atlas/${slug}/${p}`, `<main><h1>${label} ${p}</h1><a href="/v2/atlas/${slug}">Up to ${label}</a>
    <form method="post" action="/v2/atlas/pins"><button type="submit">Add pin</button></form></main>`])];
  })),
};
