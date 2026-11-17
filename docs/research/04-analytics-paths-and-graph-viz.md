# Product-analytics path tools and graph visualisation

Slice 4 of the Ariadne build-vs-buy research. Researched on 2026-11-16. Nothing was signed up for, installed or run.

- Part A covers product-analytics tools that work out flows from **real user traffic** (autocapture, paths, journeys, replay). They do not crawl.
- Part B covers graph rendering and layout libraries for the CHART viewer.

How each row was verified:

- **read**: vendor docs or pages fetched on 2026-11-16.
- **search**: web-search summaries, mostly third-party, so weaker evidence.
- **registry-checked**: npm registry and GitHub API queried on 2026-11-16.
- **unconfirmed**: not verified.

Ariadne's five parts: MAP, MEASURE, CHART, GUIDE, DIFF.

**Bottom line for Part A:** none of these tools builds a full screen-state graph, and none counts the controls on a screen. They record only what users actually *did*: pages or events visited and elements clicked. Controls nobody touched never show up. So they can't replace the crawl. They are a good source of **edge weights** and of evidence for the **main flows**.

## Part A: analytics, path and journey tools

| Tool | What it does | Licence | Cost (as found) | Self-host | API | Exports | Parts covered | Verified how |
|---|---|---|---|---|---|---|---|---|
| PostHog | Autocapture, Paths (Sankey of pageview/screen/custom events/SQL steps), funnels, heatmaps, replay, toolbar | MIT outside `ee/`; `ee/` proprietary | Free tier about 1M events/mo and 5K replays/mo, then usage-based (third-party figures; official pricing page did not render) | Yes: Docker Compose "hobby" deploy, MIT, free-plan features only, no support | Yes: `POST /api/projects/:id/query/` (HogQL, FunnelsQuery, PathsQuery listed), 240 req/min, 2,400 req/h | Batch exports, file exports | MEASURE (real step counts / funnels), partial CHART (top-50 transitions), GUIDE (replay); weights for MAP | read (self-host, paths, query API docs, LICENSE); pricing = search |
| FullStory | Autocapture, replay, Journeys, element "defined objects" | Proprietary | Quote only | No | Server API; legacy export endpoint deprecated in favour of Segment Export API | Data Direct (warehouse sync, paid), Data Export add-on (Enterprise) | MEASURE (traffic), GUIDE | search |
| Heap (now Contentsquare) | Retroactive autocapture, Journeys | Proprietary | Quote | No | unconfirmed (not re-checked post-merger) | unconfirmed | MEASURE (traffic) | search (Contentsquare announced the acquisition in Sept 2023; Heap is now in Contentsquare Product Analytics) |
| Pendo | Autocapture with retroactive Page/Feature tagging, Paths, Funnels, in-app guides | Proprietary | Free ≤500 MAU (third-party); paid by quote | No | unconfirmed (Pendo has an Aggregation API, not re-read) | unconfirmed | MEASURE (traffic), **GUIDE** (in-app guides are the closest commercial match to Ariadne's GUIDE) | search; Paths help article URL returned 404 |
| Amplitude | Autocapture, Journeys (formerly Pathfinder) | Proprietary | Free Starter about 2M events/mo (third-party, sources conflict) | No | Dashboard/Export APIs (not re-read) | Raw export (not re-read) | MEASURE (traffic) | search |
| Mixpanel | Flows (Sankey paths), funnels, replay | Proprietary | Free about 1M events/mo (sources conflict 1M vs 20M) | No | Query API (not re-read) | unconfirmed | MEASURE (traffic) | search |
| Contentsquare | Zoning (per-zone engagement on a page), Journey Analysis (sunburst), replay; owns Hotjar and Heap | Proprietary | Enterprise quote | No | unconfirmed | One reviewer says journey results can't be exported as a table | MEASURE (traffic per zone); closest to "per-screen element" view, but only for defined zones | search |
| Hotjar (Contentsquare) | Heatmaps, recordings, surveys; no path graph | Proprietary | Free tier figure disputed (20K vs 200K sessions/mo); Growth about $49/mo (third-party) | No | unconfirmed | unconfirmed | GUIDE-adjacent (qualitative) | search |
| OpenReplay | OSS replay, product analytics, Journeys (paths, drop-offs, loops, dead ends) | AGPL-3.0 core, MIT in some directories, `ee/` proprietary | OSS free; Dedicated about $199/mo (third-party) | **Yes** (full) | REST API (not re-read) | unconfirmed | MEASURE (traffic), "dead ends" from data, GUIDE (replay) | registry-checked (LICENSE, GitHub); features = search |
| Microsoft Clarity | Free heatmaps, replay, rage/dead-click metrics | Proprietary (free) | Free | No | Data Export API: aggregate only, **10 requests/day/project**, last 1-3 days, ≤1,000 rows, dimensions incl. URL | Aggregates only | MEASURE (per-URL friction: dead/rage clicks) | read (Data Export API doc) |
| LogRocket | Replay, errors, analytics, Galileo AI | Proprietary | Free 1K sessions/mo; Core from $83/mo; Pro from $292/mo (per search summary of official page) | Self-hosted enterprise option unconfirmed | unconfirmed | unconfirmed | GUIDE (debug replay) | search; no acquisition found |
| Smartlook (Cisco) | Replay, heatmaps, funnels | Proprietary | **End-of-sale 2026-05-31**, last renewal 2026-08-31, paid subs end by 2027-08-31 | No | n/a | n/a | Exclude, being discontinued | search (Cisco EoL notice) |

### Per-tool notes

- **PostHog**: flayr **already uses it**. The repo search found these files:
  - `firefly-events/flayr` `apps/dashboard/src/providers/posthog.tsx` (`autocapture: true`, `capture_pageview: 'history_change'`, `session_recording`).
  - `apps/dashboard/src/lib/posthog.ts`.
  - `apps/dashboard/src/lib/posthog-query.ts`, a read-only HogQL reader.
  - `scripts/posthog-provision.js`.

  So autocaptured `$autocapture` events (element chain, text, `attr__*`) and `$pageview` with `$current_url` already exist. Ariadne could compute route→route transition counts and element click counts in HogQL.
  - Paths limits: shows only the 50 most common transitions, default 5 steps.
  - URL cleaning rules (`/user/123` → `/user/:id`) map directly onto the problem of turning a URL into a screen-state node.
  - Self-host is free-plan features only, with no support.
  - Docs: https://posthog.com/docs/product-analytics/paths, https://posthog.com/docs/api/queries, https://posthog.com/docs/self-host.
- **FullStory**: element definitions and journeys are strong, but data leaves only through paid add-ons. https://developer.fullstory.com/
- **Heap / Hotjar / Contentsquare**: one vendor now. Zoning is the only commercial feature that scores *page regions*. Zones are hand-defined and only interactions are counted, not all controls. https://contentsquare.com/glossary/zoning-analysis/
- **Pendo**: retroactive tagging of pages and features over autocapture is conceptually close to Ariadne's control inventory. It still counts only the elements you tag, and the guides layer is the commercial benchmark for GUIDE. Pricing is opaque. https://www.pendo.io/
- **Amplitude / Mixpanel**: Journeys and Flows are Sankeys over events. They give step counts per path, but no graph of screens or controls. https://amplitude.com/ https://mixpanel.com/
- **OpenReplay**: the only fully self-hostable OSS option apart from PostHog. Its AGPL core matters only if Ariadne embeds or modifies it. https://openreplay.com/product/feature/journey-analysis
- **Clarity**: free, but the export API is too limited to feed edge weights (10 calls/day, aggregate). https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data-export-api
- **Smartlook**: end-of-sale. https://www.cisco.com/c/en/us/products/collateral/software/smartlook-com-eol.pdf

### Can they complement a crawl? Yes, for edges and flow selection, not for nodes

- **Edge weights.** Map a crawl edge (route A → action → route B) to an analytics transition (`$pageview` A followed by B in the same session). Map an element click to the crawl's selector and text. PostHog autocapture records the element chain, so matching on a selector or `data-attr` is feasible. Not verified against flayr's data.
- **Main-flow selection.** Rank paths by sessions or users (PostHog Paths/Funnels via the query API). Highlight the top-N on the crawl graph with *real* step counts beside the *minimum* crawl step counts.
- **Coverage gaps both ways.** Crawl edges with zero traffic are candidate dead features. Traffic transitions the crawl never found expose crawl gaps (auth, roles, data-dependent states).
- **Friction overlay.** Rage and dead clicks from PostHog or Clarity can colour nodes.

## Part B: graph rendering and layout libraries

| Library | Licence | Scale (comfortable) | Directed layouts | Interaction | Maintained | Verified how |
|---|---|---|---|---|---|---|
| Cytoscape.js 3.35.0 | MIT | Thousands of nodes on canvas. WebGL renderer (preview since 3.31, Jan 2025) took a 3.2K-node/68K-edge graph from about 3 to 10 FPS | Built-in breadthfirst; dagre, ELK, klay, cola via extensions | Rich: selectors, style-by-data, filtering, compound nodes, path algorithms (Dijkstra, BFS) built in | Yes (npm 2026-11-10, 11.3K stars) | registry-checked; WebGL = read (blog) |
| Sigma.js 4.0.6 + Graphology 0.26.0 | MIT / MIT | WebGL, aimed at thousands to tens of thousands of nodes | No hierarchical layout built in (ForceAtlas2, noverlap). Compute positions with ELK/dagre and feed them in | Hover, zoom, reducers for highlight/filter; Graphology has traversal and shortest path | Yes (sigma npm 2026-11-10; Graphology last npm release 2025-01, repo active 2026-11) | registry-checked |
| React Flow (@xyflow/react 13.0.1) | MIT | DOM/SVG nodes. Docs give no count; advice is to memoise and collapse/hide subtrees. Sluggish around hundreds of rich nodes (anecdotal) | None built in. Official examples use dagre/ELK | Best for rich custom node UIs (screenshots, metrics cards) and editing | Yes (npm 2026-11-16, 39K stars) | registry-checked; perf doc read |
| elkjs 0.12.1 | EPL-2.0 OR GPL-3.0-or-later | Layout only (worker-capable); fine for 1K+ nodes but slower than dagre (unconfirmed benchmark) | **ELK Layered** (Sugiyama, ports, orthogonal edge routing), plus Mr. Tree, Radial, Stress, Force | n/a (layout engine) | Yes (npm 2026-10-28) | registry-checked; algorithm list read |
| dagre (@dagrejs/dagre 3.1.3) | MIT | Layout only, fast for low thousands (unconfirmed benchmark) | Sugiyama layered (rankdir TB/LR) | n/a | Yes under `@dagrejs/dagre` (2026-10-24). Old `dagre` package is stale (0.8.5, 2019) | registry-checked |
| Graphviz via @hpcc-js/wasm 2.36.0 / @viz-js/viz 3.31.0 | Apache-2.0 / MIT wrappers. Graphviz itself is EPL (unconfirmed which version is bundled) | `dot` is good for hundreds to low thousands; outputs static SVG | `dot` (best-in-class layered), neato, fdp, sfdp, twopi, circo | Static SVG; interaction must be added yourself | Yes (2026-10 / 2026-09) | registry-checked |
| d3-force 3.0.1 | ISC | SVG about 1-2K, canvas more | No (force only); d3-dag is separate (not checked) | Fully custom | Yes (npm 2026-11-03) | registry-checked |
| G6 (@antv/g6 5.1.1) | MIT | Canvas/WebGL renderers via AntV G; claims large-graph support (count unconfirmed) | dagre/antv-dagre, combo layouts, force, radial, etc. built in | Rich built-in behaviours, plugins (minimap, legend, filtering) | Yes (repo push 2026-11-13; npm 2026-05) | registry-checked |
| vis-network 10.1.5 | Apache-2.0 OR MIT | Canvas; slows past a few thousand with physics (unconfirmed) | Hierarchical layout (direction, sortMethod) | Clustering, hover, select | Yes (npm 2026-11-08) | registry-checked |
| Mermaid 12.3.0 (stateDiagram) | MIT | **Default `maxEdges: 500`**, `maxTextSize: 50000`. Unsuitable for a 5K-node graph | dagre default; ELK optional | Minimal (static) | Yes (npm 2026-11-03, 91K stars) | registry-checked; limits read in `config.schema.yaml` |
| Gephi (desktop) | GPL-3.0 (CDDL dual historically, unconfirmed) | 100K+ nodes (desktop) | Force-based mainly; hierarchical via plugins | Desktop analyst tool, not embeddable | Yes (repo push 2026-11-08) | registry-checked (GitHub) |
| Neo4j Bloom | Proprietary (Neo4j commercial / Aura) | unconfirmed | Force/hierarchical (unconfirmed) | Search-driven exploration | unconfirmed | not checked; requires Neo4j as the store, which is a poor fit |

### Notes

- **Directed flow layout is the hard part.** Layered (Sugiyama) layout makes "steps through a flow" readable. Options: ELK Layered, dagre, Graphviz `dot`. Force layouts (Sigma's ForceAtlas2, d3-force, vis physics) show clusters but hide flow direction.
- **At 500-5,000 nodes**, rendering the full graph at once needs canvas or WebGL (Cytoscape, Sigma, G6). DOM-based React Flow is fine for a **focused sub-graph**, e.g. one flow or one role's neighbourhood of 50-300 nodes with screenshot thumbnails. It is not fine for the whole app.
- **Licences**: all embeddable libraries are permissive except elkjs. elkjs is EPL-2.0, weak copyleft at file level, so using it unmodified as a dependency is fine.
- **Links**:
  - https://js.cytoscape.org/
  - https://blog.js.cytoscape.org/2025/01/13/webgl-preview/
  - https://www.sigmajs.org/
  - https://graphology.github.io/
  - https://reactflow.dev/learn/advanced-use/performance
  - https://eclipse.dev/elk/reference/algorithms.html
  - https://github.com/dagrejs/dagre
  - https://github.com/hpcc-systems/hpcc-js-wasm
  - https://g6.antv.antgroup.com/
  - https://visjs.github.io/vis-network/
  - https://mermaid.js.org/

## Implications for Ariadne

1. **Recommended CHART stack: Cytoscape.js with ELK Layered (elkjs, in a Web Worker) as the main whole-app viewer.**
   - Data-driven styles cover colour-by-complexity (controls per screen, depth).
   - Selectors and filters cover "100+ controls", "flows over 10 steps" and "dead ends" (out-degree 0).
   - Built-in shortest paths and BFS give step counts and highlighted paths.
   - Compound nodes can group by route or role.
   - Turn on the WebGL renderer if a role graph goes past a few thousand nodes.
   - Fallback if Cytoscape can't keep up past about 5K: Sigma.js + Graphology, with positions precomputed by ELK.
2. **Use React Flow for drill-down views**: a single flow, or a node's neighbourhood, with screenshot thumbnails and metric cards. Reuse the ELK coordinates.
3. **Use Graphviz `dot` (via @hpcc-js/wasm) for static artefacts**: SVG in per-release DIFF reports and CI comments. Mermaid only for tiny embeds of fewer than 500 edges in markdown.
4. **Keep one graph model** (nodes/edges JSON stored with each crawl). Layout and rendering are interchangeable views over it. DIFF compares graph models, not layouts.
5. **Analytics feed, later. Start with PostHog, since flayr already runs it with autocapture, pageview and replay on.**
   - Pull `$pageview` transitions and `$autocapture` element clicks via the HogQL query API (rate limits: 240/min; use batch export for bulk).
   - Normalise URLs with the same route-template rules as the crawler.
   - Join on route + selector/text to put `sessions`/`users` weights on crawl edges.
   - Define "main flows" as the top-N weighted paths. Show crawl minimum steps beside observed median steps.
   - Flag zero-traffic crawl edges and traffic-only transitions as coverage gaps.
   - Keep the adapter generic so OpenReplay (self-host) or Amplitude/Mixpanel exports could plug in.
   - Clarity's API is too limited to rely on.
   - Not verified yet: which PostHog project or projects flayr uses for flayr.social, and whether autocapture element chains carry stable selectors.
6. **Build, don't buy, for MAP and MEASURE.** No analytics tool counts every control per screen or builds a state graph. Pendo's guides are the commercial benchmark for GUIDE.
