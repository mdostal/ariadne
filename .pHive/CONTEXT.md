# Project CONTEXT

Ariadne crawls a running app as each user role at each viewport, maps every screen state and the actions between them, and scores the UI's complexity. Measure, Chart, Guide and Diff all read the same snapshots. Like every Pantheon god, it ships a UI app, a CLI, an MCP server and an installer.

## Terminology

- **Stage**: one of the five steps: **Map** (crawl → snapshot), **Measure** (score screens and flows), **Chart** (whole-app graph coloured by score), **Guide** (agents route users through flows over the graph), **Diff** (release-to-release graph comparison). See README.md.
- **Snapshot**: one crawl of one target, role and viewport at one app version. Its id is `<target>-<role>-<viewport>-<UTC stamp>`. It is written to `runs/<id>/` as `graph.json`, `graph.sqlite`, `checkpoint.json` and one screenshot per state under `screens/`. See docs/graph-schema.md.
- **Target**: the app being crawled (e.g. `flayr`). It is defined entirely by a config in `configs/`.
- **Role**: the user identity a crawl runs as (`signed-out`, trial, paid, admin), supplied through Playwright `storageState` for test accounts.
- **Viewport**: the window size a crawl runs at. Fully configurable: presets `desktop` (1440×900), `tablet` (768×1024, touch) and `mobile` (390×844, touch; `phone` is an alias), any `WxH[,touch]`, or `auto` from the app's CSS breakpoints. Today's code has only `desktop` 1280×800 and `phone`; the new set lands in this epic. Each viewport is a separate snapshot.
- **State**: one distinct screen condition: route plus open dialogs, selected tabs and the set of visible controls. Its id is the **signature**.
- **Signature**: sha256 (first 16 hex chars) of the normalized route, dialogs, tabs and the set of `role:name` controls. The same screen gets the same id across runs. See src/signature.ts.
- **Near-duplicate**: a new signature on the same route whose control set has Jaccard similarity ≥ 0.85 with a known state, where both sides differ. It is merged into that state (rotating content). A strict superset, such as an opened menu, is a new state.
- **Control**: an interactive element with role, accessible name, selector, box (geometry) and visibility (`visible` / `folded` / `hidden`).
- **Edge**: an action from one state to another (`click`, `select`, `type`, `navigate`). `activated: false` means it was mapped but never pressed.
- **Risk**: why a control is never pressed: `destructive`, `outbound`, `form-submit`, `session` or `download`. Classification is fail-closed (D3).
- **Collector**: the in-page script `src/browser/collect.js` that extracts controls and DOM safety facts. It is the capture source, chosen over `ariaSnapshot` in D5.
- **reach(state)**: how the crawler returns to a state. It loads the state's `entryUrl`, or else reaches the parent state and replays the `via` action.
- **Budget**: crawl limits (`maxStates`, `maxDepth`, `timeLimitSec`, `perRouteCap`, `maxActionsPerState`, `hardMaxStates`). When one cuts the crawl short, the status is `budget-exhausted`.
- **Mode** (D10): `bounded` (default) caps a crawl by `maxStates`, `timeLimitSec` and a hard `maxDepth`. `full` ignores those three and runs chunk after chunk until the frontier is empty or an overall cap (`--total-states`, `--total-time`, `budget.hardMaxStates`) is reached; `maxDepth` there is only the frontier's depth penalty. `flows` has bounded's caps and a soft `maxDepth`, and walks towards the declared flows until each is reached (walkthroughs.json); `full --flows-first` does that walk as a first phase (D10 part 4).
- **Session limit / chunk**: `--session-limit` splits a long crawl into short, resumable runs. A run stopped this way is `interrupted`. In full mode one session is one **chunk** (`--session-limit` required, `--chunk-states` optional). `CheckpointV2.chunk.completed` (full mode; 0 in bounded) is the one chunk counter: +1 per session that finished (limit, chunk cap, empty frontier or overall cap), never for a stop request or an error.
- **Politeness**: the pause before each action and each navigation (`actionDelayMs`), one crawl per machine (the lock) and pausing while load is high (D4).
- **Leaf metric**: one raw measurement in its own unit (e.g. interactive controls above the fold, required inputs, predicted seconds for a flow). Kept forever; the raw value is canonical.
- **Leaf score**: a leaf mapped to 0–1 complexity with fixed, versioned anchors (`simple` → 0.1, `typical` → 0.5), set per leaf × viewport class × scope. The curve is Lighthouse's log-normal. See `scoring-curves@N`. Selected at read time: `scores.json` keeps raw values only, and the scores come from the curves version the reader picks (`current` pointer by default; `none` = uncalibrated), so switching versions re-grades with no re-measure.
- **Relative vs score (colour)**: before a leaf is calibrated the UI colours it **relative**: its within-set quantile (rank among the crawl set's states of the same viewport class and scope) in a blue palette, always labelled "relative (within-set quantile, not a score)". A **score** is a calibrated leaf, family or complexity score in the orange palette, labelled "score (basic average)". Family and complexity read "not yet calibrated" until a curves version is selected. The States table and the App graph use both the same way (G1 brief rule (a)).
- **Family**: a group of leaves. The eight are Items, Groupings, Levels, Connectivity, Path cost, Visual, Design consistency and Accessibility. A family's score is the unweighted mean of its applicable leaf scores, labelled "basic average".
- **Complexity**: the unweighted mean of family scores (per state, per flow, per app), labelled "basic average" and drillable to every leaf. A weighted combined heuristic comes later.
- **Scope**: `fold` (first viewport, no scrolling) or `page` (the whole page). Every per-state leaf is measured for both.
- **Viewport class / crawl set**: each viewport (desktop, tablet, mobile, custom, or `auto` from CSS breakpoints) is its own snapshot. A crawl set groups one run's snapshots across viewports.
- **Depth vs Levels**: `State.depth` is the discovery depth: the minimum hops from the start found so far over traversable edges (`isTraversable`), lowered when the crawl finds a shorter way in (D10). `parent`/`via` keep the first discovery path, the one that replays. **Levels** is the shortest path recomputed post-crawl from the whole graph, the one used for scoring.
- **Coverage**: whether a state was fully explored (`complete`), capped (`partial`) or never explored (`unexplored`). Structural scores on partial crawls are flagged.
- **Path-cost engine**: a timing model that turns a flow's steps into predicted seconds (engine A: KLM + Fitts + choice cost; engine B: Cogulator). Engines are compared on the same paths.
- **StateMatcher**: a config predicate (route, title, heading, dialog, or control role+name) that picks the states a flow starts at, passes through or ends at.
- **Key flow**: a named user goal (e.g. "sign up and publish a first post"). It is measured as steps, clicks, typing, screens and branches along a path in the graph.
- **Measure vs digest**: two score models read the same snapshot. `ariadne measure` (`src/measure/`) writes raw leaves to `scores.json`, scored at read time (leaf metric, family, complexity above). `ariadne digest` (`src/digest.ts`, PANT-1388, D13) writes `measures.json`: one weighted 0-100 score per screen from ten counts (controls, words, sections, fields, depth, modals, links out and so on), plus steps, clicks and dead ends per key flow, with weights, scales and thresholds under the `measure` config key. On main the digest was called `ariadne measure`; it was renamed when main was merged into this epic. See docs/measures.md.
- **Heavy screen / long flow / dead end** (digest): a screen whose digest score or any listed count reaches its threshold; a flow whose steps, clicks, typing fields or screens reach theirs; a completely explored state (coverage `complete`) with no edge onward except to itself.
- **Chart site**: the static site `ariadne chart` builds from one or more snapshots (PANT-1389, D14): screens are nodes coloured by digest score, actions are edges, nav areas are boxes. It opens from `file://` and publishes as is, and shows the crawler's masked screenshots. It is separate from the App graph view of the UI (D8). See docs/chart.md.
- **Guide** (PANT-1391, D15): answers "how do I get to X" from a snapshot, never from a live crawl. A **goal** is a named target under the `guide` config key, a key flow of `measure.flows`, or free text matched by word overlap. The answer is a `RouteAnswer`: the shortest route from the person's current screen, each step with the control's selector, Playwright locator and placement. The same answer comes from the CLI (`ariadne guide route`), the HTTP API (`guide serve`), the MCP server (`guide mcp`) and the client script. The guide never presses anything. See docs/guide.md.
- **Drift / break** (guide): the client script found a step's control by a later rung of its ladder than key or test id (drift), or not at all (break). Both are appended to the drift log, which becomes the re-crawl list.
- **D0–D6**: numbered decisions in docs/decisions.md. Later ones: D7 metric tree, D8 the UI, D9 viewports and crawl sets, D10 the priority frontier, D11 robots.txt, D12 Cogulator, D13 digest and contrast pass, D14 chart site, D15 guide.
- **PANT-nnnn**: Linear issue ids (PANT-1387 crawler, PANT-1393 build-vs-buy).

## Key paths

- `src/cli.ts`: CLI entry (`crawl`, `summarize`).
- `src/crawler.ts`: the BFS crawl loop, `reach`, settle, checkpoints and resume.
- `src/safety.ts`: risk classification of controls and URLs.
- `src/signature.ts`: route normalization, state signature, near-duplicate test.
- `src/model.ts`: snapshot types and `SCHEMA_VERSION`. Keep it in sync with docs/graph-schema.md.
- `src/store.ts`: JSON and SQLite writers and readers (`SQL_SCHEMA`).
- `src/config.ts`: defaults that `configs/*.json` merges over.
- `src/digest.ts`, `src/digest-out.ts`, `src/cli/digest.ts`: `ariadne digest` (definitions and score; markdown and SQLite output; the command).
- `src/chart.ts`, `src/chart-site.ts`, `src/chart-layout.ts`, `src/chart-config.ts`, `src/viewer/`, `src/cli/chart.ts`: the chart model, the static site builder, the build-time ELK layout, its config, the browser viewer and the command.
- `src/guide.ts`, `src/guide-server.ts`, `src/guide-mcp.ts`, `src/guide-client/guide.js`, `src/cli/guide.ts`: goal matching and routing, the HTTP API, the MCP stdio server, the in-page client and the command.
- `src/actions.ts`: find a recorded control again and perform a recorded action, for the code merged from main. The crawler keeps its own copies.
- `src/lock.ts`: the machine-wide crawl lock (`ARIADNE_LOCK`, else `ARIADNE_HOME/crawl.lock`, else `~/.ariadne/crawl.lock`).
- `src/paths.ts`: `ARIADNE_HOME` and runs-root resolution, `confine()`, the slug rule (`SLUG_RE`) and the private-file helpers (`ensurePrivateDir` 0700, `writePrivateAtomic` 0600). Every writer goes through it.
- `scripts/env.sh`: the host-rule environment. Run every install, test and crawl as `scripts/env.sh <command>`.
- `test/`: node:test suites. `test/fixtures/server.ts` is the local fixture app for integration crawls.
- `spikes/`: experiments behind decisions (D5).
- `docs/runs/`: committed run summaries. `runs/` itself is git-ignored.

## Conventions

- Target-specific values go in config, never in code.
- When in doubt, block: a missed edge is cheap; a real post or payment is not.
- An LLM may label states or fill forms, but it never drives the crawl. The map must be repeatable to diff.
- Signed-in crawls use our own test accounts on dev only.
- Wrap commodity open-source parts and build the core. No hosted product as the graph source.
- On dragon, everything agent-made lives under `/pantheon`. Run Ariadne through `scripts/env.sh <command>`, which sets `TMPDIR`, `ARIADNE_HOME`, the Playwright and npm caches and a sandbox `HOME` there.

## Canonical references

- README.md: purpose, prior art, usage, safety.
- docs/decisions.md: D0–D6.
- docs/graph-schema.md: snapshot format v1.
- docs/research/README.md: build-vs-buy evidence (PANT-1393).
- .pHive/project-profile.yaml: Hive profile, north star and scoring model.
