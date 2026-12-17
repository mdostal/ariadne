# Grill Record — ui-complexity-scoring

**Source draft:** `.pHive/epics/ui-complexity-scoring/docs/design-discussion.md`
**CONTEXT.md substrate:** present (`.pHive/CONTEXT.md`)
**inconsistency_risk_signals:** absent (heuristic pass). The research brief has no `inconsistency_risk_signals` field, so its §5 Risks and §6 Open questions were used as the focus instead.
**round_number:** 1
**unresolved_count:** 21
**Generated:** 2026-11-20T19:13:41Z

Ground truth checked: `README.md`, `docs/decisions.md` (D0–D6), `docs/graph-schema.md`, `docs/runs/*.md`, `src/{crawler,config,lock,model,store,summary,cli}.ts`, `src/browser/collect.js`, `test/*.ts`, `.pHive/cross-cutting-concerns.yaml`, `.pHive/project-profile.yaml`, `/pantheon/code/portunus/ui/proxy.ts`, and the Playwright 1.64.1 type definitions. The draft's cited locations are accurate. `addState()` is at `src/crawler.ts:452`, `screenshots: boolean` at `src/config.ts:91-92` (default `false` at `:158`, never read), and the lock default at `src/lock.ts:8`. The 776-of-1171 inferred-edge count matches `docs/runs/2026-11-17-flayr-signed-out-desktop.md`. Playwright 1.64.1 types include `type: "webp"` (quality 100 is lossless), `scale: "css"` and `animations: "disabled"`. The findings below are about what the draft builds on those facts.

## Summary

- Vocabulary mismatches: 4 findings
- Hidden assumptions: 7 findings
- Unresolved tensions: 4 findings
- Convention violations: 4 findings
- Posture mismatches: 2 findings

## Vocabulary mismatches

- **V1**: "Depth" means two things. `State.depth` is the BFS depth at first discovery: `docs/graph-schema.md:62` ("BFS depth from the start state"), the `states.depth` SQLite column, `summary.ts`, the committed `docs/runs` tables, and CONTEXT ("depth: levels from the start state"). The draft keeps that field and introduces a recomputed shortest-path **Depth** dimension under the same name.
  - Draft location: line 21 ("**Depth:** how many levels down it is"), line 33 ("`depth` is the wrong depth for scoring"), line 63 (`depth.ts`)
  - Reference: `docs/graph-schema.md:62`, `src/summary.ts` (`maxDepth`, `heaviest[].depth`), `.pHive/CONTEXT.md` (Dimension score)
  - Question for planner: After this epic, which "depth" do the UI, `summarize` and `graph.sqlite` show, and should one of the two be renamed or redocumented so readers can't confuse them?

- **V2**: "Screen" is used where the data unit is a **State**. CONTEXT defines a State as a route *plus* open dialogs, selected tabs and the visible control set. A menu, modal or tab is its own state, and rotating carousels already produce extra home-page states (`docs/runs/README.md`: 2 on desktop, 3 on phone). The draft says "per screen", `screen_scores`, "which screens are the heaviest" and "Screen detail", but the scores are keyed by state.
  - Draft location: line 19 ("per screen, per flow and per app"), line 27 ("which screens are the heaviest"), line 65 (`screen_scores`), line 88 ("Screen detail")
  - Reference: `.pHive/CONTEXT.md` (State, Near-duplicate), `docs/runs/README.md`
  - Question for planner: Is the scoring unit the state or a route-level screen? If it's the state, how is "heaviest screen" kept from listing the same route several times (menu-open variants, carousel variants)?

- **V3**: The dimension list and its names shift between documents. Section 1 names four dimensions: Items, Depth, Connectivity and Path cost. CONTEXT's "Dimension score" names six: items, depth, navigation path and clicks, interaction graph, visual load and real-traffic weight. The profile's `scoring_model` adds "back-tracking" to the interaction graph. Section 8 says "5 dimensions + composite". The combined layer is called "combined complexity score" and "composite" in the draft but "Complexity heuristic" in CONTEXT.
  - Draft location: lines 20–24, line 77 ("Slice 4: composite"), line 159 ("5 dimensions + composite")
  - Reference: `.pHive/CONTEXT.md` (Dimension score, Complexity heuristic), `.pHive/project-profile.yaml` `north_star.scoring_model.dimensions`
  - Question for planner: What are the canonical dimension names and count for this epic, which CONTEXT dimensions (visual, real-traffic, back-tracking) are explicitly out, and will CONTEXT or the draft be updated so they agree?

- **V4**: `screenshots` changes meaning and shape. The existing doc comment says "Record a **full-page** screenshot per state" and the type is `boolean`. The draft makes viewport capture the default and then refers to `screenshots.fullPage: 'never' | 'on-demand' | 'always'`, which can't hang off a boolean key. "on-demand" is not defined either: there is no later moment when the page is still on that state.
  - Draft location: line 31 ("`screenshots: boolean` already exists"), lines 55–56
  - Reference: `src/config.ts:91-92`
  - Question for planner: What is the config shape (a boolean plus a sibling key, or an object), what does "on-demand" mean after a crawl has finished, and how do existing `configs/*.json` files that omit or set the key keep validating?

## Hidden assumptions

- **H1**: The draft treats an unexplored state as app structure. On the flayr runs only 37 of 104 desktop states and 44 of 113 phone states were explored (`docs/runs/*.md`; "No depth-3 state was explored"). `explore()` is the only place that adds a state's out-edges: performed, `inferred-from-href` and blocked risky edges (`src/crawler.ts:583-700`). Every unexplored state therefore has **zero** out-edges, and a state at the depth cap has only blocked edges.
  - Draft location: line 64 ("dead ends (no non-blocked out-edges), betweenness …, Botafogo compactness and stratum"), line 70 ("branches (the out-degree along the path)"), line 63 (shortest-path depth)
  - Why this matters: About two thirds of flayr's states would score as dead ends. Betweenness, compactness, stratum and branch counts would measure crawl coverage rather than the app, and shortest-path depth is only an upper bound where unexplored states hide links. Every flayr run so far is `budget-exhausted`.
  - Question for planner: How does Measure tell budget artefacts (`explored: false`, `actionsCapped > 0`, `status: budget-exhausted`, `budget:*` edges) apart from real structure? Does it score incomplete snapshots, flag them, or refuse them?

- **H2**: The draft assumes the screenshot shows the same moment and frame as the recorded state. `settle()` ends with `sleep(actionDelayMs)` *after* its final collect (`src/crawler.ts:363-379`; 1000 ms on flayr), so "shoot right after settle" happens at least 1 s after the RawPage that became the State. Control boxes are in **page** coordinates and `folded` is relative to the *first* viewport (`docs/graph-schema.md:80-81`, `collect.js:159-189`). A viewport screenshot shows whatever the scroll position is at that moment, and Playwright scrolls a clicked control into view, so menus or dialogs opened from folded controls are shot mid-page. `addState()` is also synchronous and has two call sites (`:285`, `:682`).
  - Draft location: line 31 ("The page is settled on that state right then"), line 55 (viewport capture), line 88 (control boxes overlaid), line 102 (mitigation), Q7 line 128
  - Why this matters: The Screen detail overlay can misalign, and with viewport-only capture by default, folded controls (most of flayr's help-center weight) can't be shown at all.
  - Question for planner: At what scroll position and moment is the screenshot taken, how are page-coordinate boxes mapped onto a viewport image, and how does Screen detail show folded controls when full-page capture is off?

- **H3**: The draft assumes Measure can own tables inside `graph.sqlite` and that a multi-snapshot database exists. `writeGraphSqlite` builds a fresh temp file and renames it over the target (`src/store.ts`; graph-schema: "Each run writes a fresh file"), and `finish()` rewrites it on every crawl completion, including after `--resume`. No SQLite reader and no loader that merges several snapshots into one DB exist in `src/`.
  - Draft location: line 35 ("Measure output should follow suit … score tables in the same SQLite"), line 65 (`screen_scores` / `app_scores` in `graph.sqlite`), line 78 ("the snapshots loaded in the DB")
  - Why this matters: A resume or re-crawl after `measure` silently drops the score tables. Writing into the file in place departs from D2's temp-plus-rename atomic writes. The reference corpus depends on a combined DB that nothing builds.
  - Question for planner: Which file owns the score tables, what builds the corpus DB and where does it live, and how does `scores.json` record which `graph.json` it was computed from, so stale scores can be detected?

- **H4**: The draft assumes `ariadne measure runs/<id>` has the inputs it needs. Flows are in the target config, device presets are "in config" and weight sets are in `weights/*.json`. But `SnapshotMeta` records only `budget`, not the config (`src/model.ts`), and the proposed CLI takes only a run directory. The target configs are also per role (`configs/flayr-signed-out.json`), so flows would be repeated in each role's config.
  - Draft location: line 66 (`ariadne measure runs/<id>`), line 69 (flows in the target config), line 75 (presets), line 79 (weight sets)
  - Why this matters: A measure re-run months later, or the UI's "run measure" button, can't reproduce the flows and presets that were used unless they are passed in and recorded.
  - Question for planner: Where does `measure` get its flows, presets and weights from, and are they written into `scores.json` so a score can be reproduced?

- **H5**: The draft says `flows.ts` "finds the cheapest path" but never defines the cost. The options are hops, clicks, or engine A's predicted seconds. If engine A's seconds choose the path, engine B (Cogulator) only re-times A's path, so the A/B shows different constants rather than two independent engines.
  - Draft location: line 70, lines 71–74 ("Showing A and B side by side is the first real 'A/B the implementations' feature")
  - Why this matters: Flow length rankings and the headline A/B feature both depend on this unstated choice.
  - Question for planner: What cost function picks the path, and does each engine pick its own path or time a shared one?

- **H6**: The draft assumes screenshots add no new exposure ("Safety (D3) is untouched: screenshots and measure are read-only"). Today a snapshot stores control names and geometry. Screenshots will store the pixels of every state, including signed-in dev.flayr test-user screens (Q4) and the proposed reference-corpus crawls of other Pantheon UIs (Q5), one of which is Portunus, a secrets UI. The new UI serves them over GET, and the Portunus `proxy.ts` pattern passes GET/HEAD through without a Host check.
  - Draft location: line 117, line 126 (Q5: "portunus, mnemosyne, heimdall"), line 84 (API routes read `runs/`)
  - Why this matters: D3 covers side effects on the target. It says nothing about the sensitivity of what Ariadne now stores and serves.
  - Question for planner: Which targets or states may be screenshotted, is masking or retention part of the screenshot contract, and should this go to a security plan review before Slice 1?

- **H7**: The draft assumes the whole UI depends on the `scores.json` contract and therefore schedules it last (Slice 5). Of the five views, the snapshots list, the app graph coloured by structural data, Screen detail (screenshot plus boxes) and snapshot Compare need only v2 snapshots. Only score colouring and Flow detail need Measure output.
  - Draft location: line 167 ("the UI depends on the scores.json contract"), lines 83–91
  - Why this matters: The UI, which every Pantheon god must have, carries the most scope-creep risk (line 106) and is scheduled where schedule pressure hits first.
  - Question for planner: Is the dependency real for every view, or can some UI views be verified earlier, before the scoring contracts settle?

## Unresolved tensions

- **U1**: The draft never says what the composite is a score *of*, and choice cost is counted twice. Items, Depth and Connectivity are per state, and Path cost is per flow. Yet the combined score is "a sortable column" without saying which table it belongs to. Choice cost is part of **Items** (line 62), feeds engine A's **Path cost** (line 72, "choice cost from `items`"), and line 81 then adds path cost and choice cost "without weights".
  - Draft location: lines 24, 27, 62, 72, 78–81
  - Tension: Per-screen and per-flow dimensions are combined into one score without a shared unit of analysis, and one quantity enters it through two dimensions.
  - Question for planner: Is the composite computed per state, per flow or per app (or one of each), and does choice cost belong to Items or to Path cost but not both?

- **U2**: Percentile normalisation competes with reproducibility and Diff. Percentile ranks against a corpus that grows as snapshots are added (line 78) change a screen's score when nothing about the screen changed. The within-snapshot fallback makes every app's distribution uniform, so app-level scores can't separate apps or releases. Meanwhile CONTEXT ("Complexity heuristic … so A/B comparisons stay reproducible"), D1 ("the map must be repeatable so that we can diff it") and README Diff ("show what got simpler or more complex") all assume comparable scores over time.
  - Draft location: lines 78–80, Q5 line 126
  - Tension: Robust normalisation, on one side, against stable, comparable scores across releases on the other.
  - Question for planner: Is the corpus pinned and versioned in `scores.json`, like the weight sets? How does a release-to-release comparison read percentile-based scores, and are the raw values the ones that get diffed?

- **U3**: Screenshot time is treated as both a budget cost and an exempt pause. Line 101 says WebP encode plus disk I/O "cuts into the 30-minute flayr budget", then mitigates by keeping it out of `elapsedSec` "the way load pauses are". D4 exempts pause time because the host is busy; screenshot time is the crawler's own work. `--session-limit` uses wall time (`src/crawler.ts:177-178`), so the two clocks would drift further apart.
  - Draft location: line 101
  - Tension: Exempting screenshot time keeps state coverage the same but quietly lengthens every crawl's wall time and time on the target, which changes what `timeLimitSec` means.
  - Question for planner: Does screenshot time count against `timeLimitSec` or not? If not, what bounds total wall time on flayr?

- **U4**: The "done" bar includes flayr flows that the draft itself says don't exist yet. "Done" asks which flows are longest on flayr (signed-out at least). The risks section says signed-out flayr "has few meaningful flows" and that the flows that matter need Clerk test credentials (Q4), which may not arrive.
  - Draft location: line 27, line 100, line 116, Q4 line 125
  - Tension: The acceptance bar depends on an external input the plan treats as optional.
  - Question for planner: If Q4 isn't answered, what flayr flows (if any) satisfy "done", or is flow acceptance on the fixture app alone?

## Convention violations

- **C1**: The proposed lock path breaks D4's "one crawl per machine". `<outDir>/../.ariadne.lock` sits beside each checkout's `runs/` (`outDir` defaults to the relative `runs`, and tests use a `mkdtemp` outDir), so two worktrees or cwds get two locks and can crawl at the same time. D4 names a machine-wide lock file. `src/lock.ts:8` already honours `ARIADNE_LOCK`, and CONTEXT's convention is to set it under `/pantheon`. Only the default breaks the host rule.
  - Draft location: line 52 (Slice 0), line 46
  - Convention: `docs/decisions.md` D4; `.pHive/CONTEXT.md` (Politeness; "Set … `ARIADNE_LOCK` under `/pantheon`")
  - Question for planner: Should the default be a fixed machine-wide path under `/pantheon`, or is D4 being amended to allow per-checkout locks? If so, where is that recorded?

- **C2**: The draft's schema-versioning policy contradicts the schema contract and itself, and leaves one change out. Line 58 says readers accept v1 while writers emit v2. `docs/graph-schema.md:14` says "Readers reject other versions", and `readGraphJson` enforces that strictly. Line 104 says nothing on disk is v1, so there is nothing to accept. Separately, `required` on controls (lines 62, 108) is a model and SQL change that isn't in Slice 1's v2 field list (lines 57–58), so v2 would ship without it and need another change in Slice 2.
  - Draft location: lines 57–58, 62, 104, 108
  - Convention: `docs/graph-schema.md:14`; `.pHive/cross-cutting-concerns.yaml` `snapshot-schema-sync`
  - Question for planner: Do readers accept v1 or reject it as the contract says, and does v2 include `Control.required` from the start (and any other planned field)?

- **C3**: The draft changes files that trigger the `crawl-safety` concern but claims safety is untouched. Slice 1 changes `src/crawler.ts` (screenshot capture, `animations: 'disabled'`, masks on `ignoreSelectors` regions), and the Items work changes `src/browser/collect.js` (`required`). Both paths are in the concern's `applies_when`.
  - Draft location: line 55, line 102, line 108, line 117 ("Safety (D3) is untouched")
  - Convention: `.pHive/cross-cutting-concerns.yaml` `crawl-safety`
  - Question for planner: Will the stories that touch these files carry the crawl-safety checklist (fixture test that risky controls stay unpressed, mutating requests still aborted), or is there a reason the concern doesn't apply?

- **C4**: Slice 0's host-rule fix covers the lock and the tests only. Other agent-run writes would land outside `/pantheon`: `npx playwright install chromium` (the profile's prerequisite) installs into `~/.cache/ms-playwright` by default; Chromium's temporary profile follows `os.tmpdir()`; and the new `ui/` brings `next build`, npm and Playwright Test caches. The single test that "asserts nothing is written outside the configured roots" has no stated mechanism.
  - Draft location: line 52, line 118 ("all outputs under `/pantheon`, enforced by Slice 0")
  - Convention: global host rule (everything agent-made under `/pantheon`); `.pHive/project-profile.yaml` `claude_md_summary` host-rule note
  - Question for planner: What is the full inventory of writers this epic adds or relies on (browsers, caches, Next.js, UI e2e), and how does the test actually detect a write outside the allowed roots?

## Posture mismatches

- **P1**: The UI reads `runs/` directly instead of going through the CLI. The Pantheon UI pattern the draft cites says API routes spawn the real CLI, with no second privileged path (research brief §3; draft line 45 describes it the same way). Line 84 instead has API routes read `runs/` directly and spawn `ariadne` only for actions.
  - Draft location: line 84 (vs line 45)
  - Posture reference: `.pHive/epics/ui-complexity-scoring/docs/research-brief.md` §3 ("API routes spawn the real CLI (no second privileged path)"); `/pantheon/code/portunus/ui/proxy.ts`
  - Question for planner: Is reading `runs/` directly a deliberate departure (for example, to serve screenshots and large graphs)? If so, where is that justified, or should the CLI gain read commands the UI calls?

- **P2**: Accessibility and contrast measurement is neither included nor deferred. D0 already names a two-engine pair for Measure: `@axe-core/playwright` plus IBM `accessibility-checker`, with colorjs.io for contrast. The README's Measure stage lists "contrast problems (light and dark)" per screen. That is the clearest existing "wrap existing tools and A/B the implementations" case the north star asks for. The draft defers AIM visual metrics explicitly (Q2) but never mentions accessibility or contrast.
  - Draft location: §1 lines 19–24, §3 (absent), Q2 line 123
  - Posture reference: `docs/decisions.md` D0 ("We use and wrap" table); `README.md:8`; `.pHive/project-profile.yaml` `north_star.goal`
  - Question for planner: Is the accessibility/contrast dimension in this epic or deliberately deferred? If deferred, can it be listed with the other deferrals so it doesn't silently fall off?

## Notes

- **Distribution deferral is explicit.** Slice 6 and Q3 defer Tauri, the installer, MCP and `agent init`. The founder memo ("Pantheon gods always have a UI": assume a UI app plus an installer) and CONTEXT ("ships a UI app, a CLI, an MCP server and an installer") both point the other way, but the draft names the deferral and gives a reason, so it isn't counted as a finding. The founder's answer to Q3 settles it.
- **Cogulator embedding** is already listed as unknown #4 (line 163) and engine B is marked optional (line 105). The plan still has no fallback scope for Slice 3 if Cogulator can't run headless under tsx with no build step. Line 42 calls it "Apache-2.0, maintained" and line 105 calls it "private", which describe different things (licence versus npm publication) and could confuse readers.
- **Signal for the gate.** H6 (stored screenshots of signed-in and secrets UIs, served over GET) would justify a `security:plan-audit` escalation flag at the design-discussion gate. It is recorded here as a signal, not a finding.
- **Overall coherence.** The draft's code citations are accurate. Most findings come from the gap between what the Map stage records under budget caps (partial exploration, page-coordinate boxes, per-run SQLite files) and what the Measure and Chart layers assume about a complete, comparable graph.

## Out of scope (this pass)

Grill does NOT propose solutions, score quality, gate work, or prioritize findings. Each finding ends with a question for the planner; the planner's job is to revise the draft (or document accepted deviations) before stories are written.
