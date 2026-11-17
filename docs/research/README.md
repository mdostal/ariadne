# Build-vs-buy research (PANT-1393, 2026-11-16)

This research asks one question: for each of Ariadne's five parts (map, measure, chart, guide, diff), does a tool already exist that we can use and wrap, or do we have to build it? About 90 tools, libraries and papers were checked. Details are in the slice files:

| File | Covers |
|---|---|
| [01-crawlers-and-agent-browsers.md](01-crawlers-and-agent-browsers.md) | Crawljax and successors, research crawlers, Playwright / Puppeteer / Playwright MCP, Browser Use, Stagehand, Skyvern, Steel, LaVague, Agent-E, computer use, Screen Map, arXiv 2410.17258 and related papers |
| [02-ai-qa-and-exploration-products.md](02-ai-qa-and-exploration-products.md) | Octomind, QA Wolf, Meticulous, Checksum, Momentic, TestMu Kane, Testim, Autify, Applitools Autonomous, mabl, Functionize, ProdPerfect, Reflect, Rainforest, Ghost Inspector, testRigor, QA.tech |
| [03-auditors-and-metrics.md](03-auditors-and-metrics.md) | axe-core, Lighthouse, Pa11y, IBM Equal Access, WAVE, Alfa, HTML_CodeSniffer, APCA / colorjs.io, AIM and visual-clutter metrics, design-lint, visual diff tools (Playwright screenshots, BackstopJS, Lost Pixel, reg-suit, Percy, Chromatic, Applitools Eyes, Argos) |
| [04-analytics-paths-and-graph-viz.md](04-analytics-paths-and-graph-viz.md) | PostHog, FullStory, Heap, Pendo analytics, Amplitude, Mixpanel, Contentsquare, Hotjar, OpenReplay, Clarity, LogRocket, Smartlook; Cytoscape.js, Sigma/Graphology, React Flow, ELK, dagre, Graphviz, D3, G6, vis-network, Mermaid, Gephi, Neo4j Bloom |
| [05-guidance-and-walkthroughs.md](05-guidance-and-walkthroughs.md) | WalkMe, Pendo Guides, Appcues, Userpilot, Chameleon, Whatfix, Userlane, UserGuiding, Product Fruits, Intercom Tours, Command AI, Frigade, Tango, Scribe, Guidde, Supademo, Arcade, Usertour, Driver.js, Shepherd, Intro.js, Reactour, React Joyride, Onborda, NextStep, Hopscotch |

## How things were verified

- **Nothing was installed or run.** The ticket allows trial installs only on dragon inside `/pantheon/code/ariadne`, one at a time, when load allows. This run was on a Multica worker container where `/pantheon/code` does not exist, and the host load average was 37–40, above the epic's limit of 30. All trials are therefore deferred to PANT-1387, where the first ones are built in anyway (Playwright, axe).
- Every row says how it was checked. **registry-checked** means the npm, PyPI, Maven or GitHub API returned the value on 2026-11-16. **read** means vendor docs, a README, a pricing page or a paper. **unconfirmed** means we could not check it.
- A second, independent check was run on the facts the decision rests on (npm registry plus `gh api`, 2026-11-16):
  - licences: Driver.js 1.14.0 MIT; Shepherd.js 16.0.0 AGPL-3.0; Intro.js 8.6.0 AGPL-3.0; Playwright 1.65.1 Apache-2.0; `@playwright/mcp` 0.0.85 Apache-2.0; `@axe-core/playwright` 4.14.0 MPL-2.0; IBM `accessibility-checker` 4.0.35 Apache-2.0; colorjs.io MIT; Cytoscape.js 3.35.0 MIT; elkjs EPL-2.0 or GPL-3.0; Skyvern AGPL-3.0; Browser Use and Stagehand MIT.
  - maintenance: Crawljax last pushed 2023-09-18; Lost Pixel archived; 12 of Octomind's 13 public repos archived.
  - Playwright 1.65 `ariaSnapshot()` takes `boxes` and `mode: "ai"` options (checked in its `types.d.ts`).
- No accounts or paid trials were created.

## Findings in one paragraph

No tool does map + measure + chart + guide + diff. The pieces exist on their own:

- Playwright gives an accessibility tree with bounding boxes for each screen.
- axe and IBM's checker audit accessibility.
- Cytoscape and ELK draw large directed graphs.
- Driver.js highlights any element on the page.
- PostHog (already in flayr) records real paths.

**No maintained open crawler builds the graph we need.** That graph is per role and per viewport, with every control's role, name, selector and box:

- Crawljax has been dead since 2023.
- The research crawlers are artifacts with no maintained code.
- **Screen Map** (MIT, one author) is the closest design. It has a screen/action `map.json`, `route --to` and Mermaid output, but it stores no viewport, role or geometry.

**No commercial product gives that graph back to us:**

- **TestMu Kane Exploration** maps screens and flows, but only inside their cloud. It has no export, and it is only on the $179/agent/month Max plan.
- **Frigade** has a browser agent that maps an app and generates tours on demand. Its map is internal, its SDK is ELv2, and it can't be self-hosted.
- **Octomind** shut down in 2026, a reminder of vendor risk.

**Nobody computes UI complexity** (controls per screen, steps per flow, density, depth). Nobody diffs an app graph between releases either; only screenshot diffs exist.

**Prior-art correction.** The original README said no DAP generates tours from a crawled map. That is wrong as stated, because of Frigade. What still holds is narrower: no product exposes the map as an open, queryable graph, computes routes over it, measures it, charts it or diffs it.

## Recommendation

| Part | Use and wrap | Build ourselves |
|---|---|---|
| **Map** | **Playwright** (Apache-2.0) as the browser driver. `page.ariaSnapshot({ mode: 'ai', boxes: true })` gives each control's role, name, state and box in one call; `storageState` holds one Clerk session per test role; device descriptors cover desktop 1280×800 and phone 390×844. Stagehand `observe()` or a Claude call is optional, only to label states and fill forms, never to drive the crawl. | The crawler loop: BFS, budgets, resume, and fail-closed safety classes so publish, pay, delete, invite and send are mapped but never pressed. State identity: route template plus structural signature, with modals and tabs as their own states. The **graph model and schema** (JSON plus SQLite, one snapshot per run with app version, role, viewport and date). Borrow ideas from Screen Map's schema and safety model and from FragGen's fragment equivalence. Do not depend on Screen Map. Crawljax supplies ideas only. |
| **Measure** | **`@axe-core/playwright`** (MPL-2.0, used as an unmodified library) for WCAG rules per state and theme. **IBM `accessibility-checker`** (Apache-2.0) as a second engine, for element bounds and its baseline diff. **colorjs.io** (MIT) for WCAG 2 and APCA contrast maths. Optionally **AIM** metric modules (MIT) or `visual-clutter` over screenshots for visual complexity. | Controls per screen by role, required vs optional fields, modals, text density, depth from start, and the flow metrics (steps, clicks, typing, screens, branches). Our own per-element contrast pass in each theme, with its box. Flayr ignores `prefers-color-scheme` and has 12 themes switched through `localStorage.theme`, so we set the theme with an init script. |
| **Chart** | **Cytoscape.js** (MIT) with **elkjs** layered layout in a Web Worker for the whole-app view. **Sigma.js + Graphology** if a graph goes past about 5k nodes. **React Flow** for single-flow drill-downs. **Graphviz** (`@hpcc-js/wasm`) for static SVGs in reports. | The viewer app: colouring by complexity, filters ("100+ controls", "flows over 10 steps", "dead ends"), highlighted main-flow paths with step counts. |
| **Guide** | **Driver.js** (MIT) as the on-page highlight. Its `element` option takes a function, so our role+name resolver plugs in. **Playwright MCP** (Apache-2.0) for agent-driven sessions; it has element refs and `browser_highlight`. | **Guide routing**: shortest path from the current screen to the goal over the graph, matching "how do I…" to a target state, confirming each live control by role and name before the step, and an MCP and HTTP guide API serving the graph. |
| **Diff** | Playwright `toHaveScreenshot` / aria-snapshot comparison per state, viewport and theme. IBM checker baselines for accessibility regressions. Argos (MIT) only if a hosted review UI is ever wanted. | **Graph diff** between snapshots: states and edges added or removed, controls per screen up or down, steps per main flow up or down. Release report. |
| **Later input** | **PostHog** HogQL API (already running in flayr with autocapture) to weight edges by real traffic and choose main flows from data. | The adapter that joins analytics events to graph edges by route template and selector. |

**Avoid:**

- **Shepherd.js and Intro.js:** AGPL plus a paid commercial licence.
- **Skyvern:** AGPL. Use it only as an external service, and only after legal review.
- **Lost Pixel:** archived.
- **Any hosted QA product as the source of the graph:** no export, and vendor risk.
- **Mermaid for the main chart:** default limit of 500 edges.

**Benchmark, don't buy:**

- **TestMu Kane Exploration** for map quality on flayr. It needs a paid plan, so the founder decides.
- **Frigade** for guide UX. It needs an account, so again the founder decides.

## The gap we own

**An open, queryable UI state graph, kept per role and per viewport, with every control's role, name, selector and geometry.** We also own the four things built on it, which nobody offers on any graph:

- complexity measures per screen and per flow;
- a whole-app chart coloured by those measures;
- agent guide routing from where the user is to where they want to go, highlighted on the real page;
- a release-to-release diff of the graph itself.

The browser driver, accessibility rules, contrast maths, graph layout and on-page highlight are commodities, and we wrap them.
