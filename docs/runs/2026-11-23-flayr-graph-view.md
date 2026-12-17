# App graph view on flayr: render timing (2026-11-23, ui-graph-view)

Input for `performance:audit` (R20). Manual run on dragon of `/graph/<id>` (ui-graph-view) on the
production standalone build, against a read-only copy of one member of the 2026-11-22 crawl set. No
crawl was run for this note, and no image is committed.

## Setup

- **Snapshot:** `flayr-signed-out-desktop-20261122T165210Z` (set
  `flayr-signed-out-set-20261122T165210Z`, desktop 1440x900), its `graph.json` copied into a lane
  scratch runs root. Not measured, so the borders show coverage from the graph's own facts.
- **Graph:** 115 states on 79 distinct routes (79 compound boxes), 1,042 edges in `graph.json`, of
  which 799 are traversable and drawn: 150 performed (solid) and 649 inferred-from-href (dashed).
  The other 243 (blocked, `budget:*`, `left-app`) are listed per state, not drawn. ELK lays out the
  simple graph: 533 distinct state pairs once parallel edges are merged and self-loops dropped.
- **Server:** `node ui/.next/standalone/ui/server.js` on 127.0.0.1, `ARIADNE_RUNS` = the scratch
  copy. **Client:** headless Chromium (Playwright 1.64.1), viewport 1440x900, a fresh context per
  load, inferred edges on (the default).
- **Machine:** dragon, 32 cores, load average 11 to 13 during the runs (other lanes were building and
  crawling), so these are upper bounds.
- **Measures:** *layout* is the worker's wall time from `elk.layout()` to its result
  (`data-layout-ms`); *time to interactive* is `performance.now()` when the Cytoscape canvas is
  ready and takes taps, from navigation start (`data-interactive-ms`); *select* is a list click until
  the canvas reports the selection (focus, dimming and centring); *toggle* is "Show inferred edges"
  off until no inferred edge is visible.

## flayr desktop, 5 loads

| Load | Layout (s) | Time to interactive (s) | Select (ms) | Inferred toggle (ms) | DOMContentLoaded (ms) |
|---|---|---|---|---|---|
| 1 | 1.66 | 2.16 | 218 | 79 | 107 |
| 2 | 1.75 | 2.09 | 204 | 75 | 58 |
| 3 | 1.70 | 2.06 | 194 | 72 | 87 |
| 4 | 1.69 | 2.05 | 224 | 81 | 77 |
| 5 | 1.61 | 1.96 | 190 | 78 | 76 |
| **Median** | **1.69** | **2.06** | **204** | **78** | **77** |

The page and the state list are usable after about 0.1 s (DOMContentLoaded); the canvas follows
about 2 s later. One Web Worker per load; the main thread does no layout.

## Where it stops: synthetic graphs

To set the canvas limits, three synthetic snapshots were built from the same graph (states copied
with new ids and routes; a chain plus pseudo-random links, 60 % of them inferred). They are harder
than a real crawl (one compound per 1.4 states, random cross-route links), so they bound the cost
from above. Two loads each:

| States / drawn edges | Compounds | Layout (s) | Time to interactive (s) | Select (ms) |
|---|---|---|---|---|
| 500 / 2,000 | 349 | 13.0, 13.0 | 13.7, 13.5 | 491, 456 |
| 1,000 / 4,000 | 693 | 26.3, 30.9 | 27.4, 32.0 | 1,878, 1,021 |
| 1,500 / 6,000 | 1,032 | did not finish in 60 s (timeout path) | n/a | n/a |

Hence the limits in `ui/app/components/AppGraph.tsx`: the canvas is drawn for at most **1,000
states and 4,000 traversable edges**, and a layout still running after **60 s** is stopped (its
worker terminated). Past either, the status line says why, and the state list, search and details
panel work as usual (`ui/e2e/graph.spec.ts` covers the over-limit case; the 1,500-state run above
exercised the timeout). A full crawl of flayr's size (a few hundred states) stays well inside.

## Follow-ups for performance:audit

- ELK layered with `INCLUDE_CHILDREN` dominates the time and grows faster than linearly with the
  number of route compounds. If full crawls approach the limit, options are: lay out route
  compounds without hierarchy handling (much cheaper, edges routed less tidily), cache positions per
  `graphHash`, or drop inferred edges from the layout input (they would still be drawn).
- Selection on the 1,000-state graph takes about 1 to 2 s (class updates on every element); batching
  only the changed elements would cut it.

## Colour by, end to end (2026-11-23, ui-graph-color-filter)

One "Colour by" change on the same flayr desktop member, timed from the select change to the canvas
recoloured with the server's new marks: the client `router.replace()`, the server re-render (loadScores
under `curves=none`, leafQuantiles, the marks), the RSC fetch, React's commit and the Cytoscape restyle,
plus two animation frames.

- **Setup:** `graph.json` (and `checkpoint.json`) of `flayr-signed-out-desktop-20261122T165210Z` and the
  set's `set.json`, copied read-only from the ops lane's runs into a lane scratch runs root, then
  `ariadne measure <run-dir>` on the copy (no crawl). Only the desktop member was copied, so the
  "relative" quantiles are over its 115 states. Production standalone build on 127.0.0.1, headless
  Chromium (Playwright 1.64.1), viewport 1440x900, `?curves=none&scope=page`, 5 fresh loads with two
  colour changes each (raw leaves: items.controls, groupings.landmarks, items.actions,
  connectivity.outDegree, items.links, items.inputs). Load average 9 to 12. The copy was deleted after.
- **Measures:** *end to end* is Node wall time from Playwright's `selectOption` to the canvas reporting
  the new colour with the transition idle, plus two frames (so it includes Playwright's own round
  trips); *fetch* is the RSC request's `responseEnd` (Playwright reported it for 3 of the 10 changes);
  *restyle* is `data-recolor-ms` (one `cy.batch()` of class and label changes on 115 nodes).

| | End to end (ms) | Fetch (ms) | Restyle (ms) |
|---|---|---|---|
| 10 changes | 187, 196, 197, 205, 211, 214, 216, 218, 226, 236 | 36, 42, 46 | 0.9 to 1.7 |
| **Median** | **213** | **42** | **1.25** |

Every change kept the canvas: `data-layout-runs` stayed 1, one Web Worker per load, and the rendered
node positions were identical before and after (the elkjs layout of about 1.7 s above never re-ran).
The server render plus fetch is about 40 ms; most of the rest is React's transition and Playwright's
polling. Filters need no server round trip (a class change, about 0.5 ms on the 15-state e2e fixture).
