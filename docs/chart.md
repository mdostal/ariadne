# Chart: the whole app as a graph

`ariadne chart` turns one or more snapshots into a static site: one page that shows every screen
as a node and every action between screens as an edge. It needs no server, opens from `file://`,
and can be published as-is (GitHub Pages, any static host). Decisions: D14 in
[decisions.md](decisions.md).

```sh
# One site from several runs: the Role, Viewport and Run pickers switch between them.
npx tsx src/cli.ts chart runs/<desktop-id> runs/<phone-id> --out site/ \
  --config configs/flayr-signed-out.json [--title "flayr, signed out"] [--no-layout]
```

Each run directory needs `graph.json`. If `measures.json` from `ariadne digest` is there, the chart
uses it. If not, the chart runs the same `measure()` at build time with the config's `measure`
block (or the defaults when there is no `--config`). That gives the same scores and D13 dead ends,
but no contrast audit. The viewer says which happened: "score (measures.json)" or "score
(computed)". A measures.json that misses states (the crawl was resumed after measuring) counts as stale. It
is ignored with a warning, and the measures are computed instead. Screenshots are the crawl's masked full-page images (`screens/<state id>.webp` or `.png`, on by default); the ones a state has are copied in.

## What the site contains

| Path | What |
|---|---|
| `index.html`, `viewer.js`, `viewer.css`, `shared.js` | The viewer (plain JS, no build step). |
| `data.js` | `window.ARIADNE_DATA = {...}`: the chart model below. A script, not JSON, so `file://` works. |
| `vendor/` | Cytoscape.js (MIT), elkjs (EPL-2.0) and their licence files. |
| `shots/<snapshotId>/<stateId>.jpg` | Screenshots, when the crawl took them. |
| `svg/<snapshotId>.svg` | A static SVG of each snapshot for reports, made at build time. |

## Reading the chart

- **Node** = one screen state (a URL, an open dialog or a selected tab are each their own state).
  - **Colour** = the digest score from `measure()`, in 5 bins (`chart.scoreBins`, default
    `<20, 20-35, 35-50, 50-65, >=65`), labelled "digest score (uncalibrated)". A neutral grey
    ramp: the more it stands out from the page, the heavier the screen.
  - **Size** = visible controls, on a sqrt scale (`chart.nodeSize`).
  - **Thick dark ring** = heavy (the measure thresholds). **Dashed ring** = dead end.
    **Brass ring** = search hit, selected screen or flow path.
- **Edge** = every action from one screen to another, merged into one edge (up to 5 action labels
  are listed under links in and out in the panel). Dotted edges were inferred from links and never pressed.
- **Not-pressed actions** (publish, delete, invite, outbound links, budget-capped) are not edges,
  because they lead nowhere we visited. They are listed in the panel. "Show not-pressed actions"
  draws them as small grey diamonds on dashed edges.
- **Boxes** = sections (nav areas): the first `chart.sectionDepth` route segments, or a named
  `chart.sections` pattern.

Click a node (or press Enter on a search result) to see its screenshot, score breakdown,
measures, heavy reasons, controls (role, name, visibility, risk), not-pressed actions, the
flows it is on, and links in and out.

## Filters

The chips cover the common cases. The filter box takes a small language:

| Term | Matches |
|---|---|
| `controls > 100` | Any measure with `> >= < <= = !=`: `controls`, `abovefold`, `hidden`, `words`, `sections`, `fields`, `required`, `depth`, `modals`, `linksout`, `contrast`, `blocked`, `out`, `in`, `score`. |
| `heavy`, `dead ends`, `modal`, `blocked` | Flags. Put `not` in front to negate (`not dead end`). |
| `flows > 10 steps` | Screens on a key flow with more than 10 steps (also `flow steps > 10`). |
| `long flows`, `on flow` | Screens on a flow flagged long, or on any found flow. |
| `route ~ /help` | Case-insensitive text match on `route`, `label`, `title`, `section` or `url`. |

Join terms with `and` or `,`; all must match. Matches stay coloured and the rest fade.
"Hide others" removes the rest, and Re-layout then lays out only the matches. Role and viewport
are pickers, because each snapshot is one role and one viewport.

**Search** matches labels first (exact, then prefix), then titles and routes. Arrow keys and
Enter pick a result; the graph centres on it and opens the panel.

**Flows** lists the key flows from `measure` with their steps. Picking one highlights its path.
A flow that ends on a not-pressed action (for example "Publish") says so.
A flow with a result goal shows its time to the result (press to result, and from the start), or
"not measurable" with its status and why (`resultStatus`, `resultMs`, `timeToResultMs` and
`resultSignal` on each flow; docs/measures.md "Result goals").

**Table** shows the same screens as a sortable table (the accessible view of the chart).

## Phone

Below 720px the filters fold behind a Filters button, and the panel becomes a bottom sheet. The
graph keeps the rest of the screen: pinch to zoom, drag to pan, tap a node for details. Tested at
390x844.

At 720px and under, or with a coarse pointer (touch) at any width, every control is at least
44x44px with 8px between neighbours, and text fields use 16px text. No text is under 0.75rem.
With reduced motion set, selecting a screen and picking a flow move the graph at once instead of
animating it.

## Exports

- **SVG**: the current view (positions, filter fading, flow highlight), drawn by our own exporter
  in `shared.js` with a title, subtitle (role, viewport, filter, flow) and legend. Build time uses
  the same code for `svg/<id>.svg`.
- **PNG**: Cytoscape's renderer at 2x, on the page background.

Both follow the current theme (Dark toggles it).

## Palette

The digest score is a 0 to 100 score in fixed bins. It is neither a rank within a set nor a
calibrated score, so it takes neither of Ariadne's two data palettes (blue means "relative",
orange means "score"). It uses a neutral grey ramp instead, labelled "digest score (uncalibrated)"
in the legend, the SVG export and `svg/<id>.svg`, with its own steps for dark mode. The ramp comes
from the mobile addendum (`.pHive/design/ariadne-ui-g1/mobile-addendum.md`, section 10). A brass
accent marks highlights. Text and rings use text colours, never a ramp colour.

| Mode | Bins (low to high) | Surface |
|---|---|---|
| Light | `#a7a7a7 #919191 #6f6f6f #505050 #343434` | `#eaecec` |
| Dark | `#505050 #686868 #898989 #a8a8a8 #c7c7c7` | `#14171a` |

The ramp has no hue, so the three colour-vision simulations leave it unchanged. Lightness moves one
way, adjacent steps differ by at least 0.07 L, and text on any step is at least 5:1. The two lightest
steps are 2.0 to 3.0:1 against the page; the panel prints each score and the legend names each bin,
so colour is never the only signal.

The page colours are Pantheon token values copied from `ui/app/globals.css` (paper, paper-raised,
hair, ink, steel-text, brass, brass-text, crit-text; steel for edges), and corners are square. The
viewer imports nothing from `ui/`. The Dark button starts from the OS setting and sets the export
theme.

## Layout

ELK layered (left to right, sections as compound nodes) runs at build time in Node, so the page
opens already laid out. Re-layout runs ELK again in the browser, in a Web Worker when the page is
served over http(s) and on the main thread from `file://`. Options are under `chart.elk`.

## Config (`chart` block of a target config)

| Key | Default | Meaning |
|---|---|---|
| `sectionDepth` | `1` | Route segments that name a section. `0` puts everything in one. |
| `sections` | `[]` | `{ match, name }` regex patterns, checked first. |
| `scoreBins` | `[20, 35, 50, 65]` | Upper bounds of the colour bins (1 to 6 bounds). |
| `nodeSize` | `{ min: 18, max: 72, sizeMaxControls: 300 }` | Node diameter range in px. |
| `filters` | `{ controlsOver: 100, flowStepsOver: 10 }` | Default chip thresholds. |
| `maxControlsListed` | `400` | Controls listed per screen in the panel. |
| `elk` | layered, RIGHT, ... | ELK options. |

Score weights, thresholds and key flows are not here. They live under `measure`
([measures.md](measures.md)), so the chart and `ariadne digest` agree.

## The chart model (`data.js`)

`ChartData { chartVersion, title, generatedAt, ariadneVersion, config, snapshots[] }`. Each
`ChartSnapshot` has `id, target, role, viewport, appVersion, startedAt, status, stopReason,
scoreSource, contrastThemes, nodes[], edges[], flows[], sections[], laidOut`. Types and field
comments: `src/chart.ts`. Bump `CHART_VERSION` when a field changes meaning.

## Scale

Cytoscape with ELK is comfortable into the low thousands of nodes. Past about 5k, D0's fallback
is Sigma.js with Graphology. That is not built yet, because flayr's signed-out map is far smaller
(D14).
