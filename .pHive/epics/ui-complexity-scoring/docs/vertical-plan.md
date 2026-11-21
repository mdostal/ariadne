# Vertical Plan: ui-complexity-scoring

> **Post-gate notes (2026-11-20). These win over the body below.**
> - **Epic split.** Steps 1a–4b plus S1 and S3 are Epic 1 (`ui-complexity-scoring`). Steps 5a–7, G2, G3 and S2 are Epic 2 (`ariadne-calibration`).
> - **Calibration is continuous.** It runs as derive → re-grade diff → accept, with a `current` pointer. Wherever this doc says "freeze" (`curves freeze`, `curves-freeze-v1`, "frozen scoring-curves@1"), read "accept the current version". Epic 2's own /plan replans step 6b.
> - **`simple` anchor** = the exemplar median (design §3b #5).
> - **Calibration exit rule:** 5 completed flayr chunks (founder), not 80% / 10.
> - **Gate G1** clears before step 1d.


**Epic:** ui-complexity-scoring · **Branch:** `feat/ui-complexity-scoring` (from `main`)
**Inputs:** horizontal-plan.md (layers L1–L12), design-discussion.md rev 4 (§3a slice map; **§3b planner resolutions win over §3, §3a and §4**; §6 Q5/Q6), research-brief.md, grill-record.md round 1, the H/V collaborative review (researcher, architect, UI designer), `.pHive/cycle-state/ui-complexity-scoring.yaml`.

Step ids follow the design's slice numbers. A fat slice splits into lettered sub-steps. Core slices 0–7 must ship; stretch S1–S3 may slip without breaking the metric tree. Each step lists candidate story ids (kebab-case) with `depends_on` for Phase C, sized at roughly 0.5–2 days.

---

## 1. Slicing Strategy

```
STRATEGY:
  Total horizontal items: ~150 across 12 layers
  Planned steps: 17 core (1a 1b 1c 1d 2a 2b 2c 3a 3b 4a 4b 5a 5b 6a 6b 6c 7)
                 + 4 stretch (S1 S2a S2b S3)
  Candidate stories: 69 core + 9 stretch, plus the gate item ui-design-pass
  First step goal: a thin real Map → Measure proof. On the fixture app at one viewport, a crawl
                   writes a v2 snapshot with a screenshot per state; `ariadne measure` writes a
                   raw scores.json with one leaf, read back through src/read. Slice 0's host
                   rule ships inside it.
  Final step goal: signed-in flayr at desktop, tablet and mobile with the four key flows (sign-up
                   as a joined flow), scored at read time against the frozen scoring-curves@1 and
                   ranked in the UI next to people's SEQ ease.

  Slicing rationale:
    - Contracts first, thinly. Schema v2 (the full §3b #1 list), raw scores.json and the read
      library land in 1a, the first step where data flows through them. A broken contract shows
      up at the step that introduced it.
    - Every crawl follows one policy from the start. Structure facts, robots.txt and recorded
      excluded edges land in 1b, before the flayr re-crawl (1c), so the first real data already
      has the facts Groupings, features and the suggester need.
    - Real data early. The flayr signed-out re-crawl is in 1c. The run queue and flayr full-mode
      chunks are in 2a, so long runs are serialized under one lock policy from then on.
    - The UI grows with every step after the 1d shell, and each step adds a view or panel. One
      /design pass (G1) covers every view in the epic, so there is no second UI gate.
    - Scores are stored raw and scored at read time, so 3a–5b rank by raw leaves, and the 6b
      freeze lights up families and complexity everywhere without re-measuring.
    - StateMatcher moves forward to 2a, because flows mode (2c) needs it before flow measurement (4a).
    - Calibration has the longest wall clock (≥ 30 exemplar sites at 3 viewports, one at a time,
      3000 ms floor). 6a starts it as soon as audits and styles exist (5a, 5b); 6c runs alongside.
    - Signed-in flayr is last among the core steps: it needs every core capability plus the credential.
```

**Gates (pre-exec escalations, merged in cycle state per §3b #11):**

| Gate | Escalation | Resolve before | Scope |
|---|---|---|---|
| G1 | `ui:major` (major), single `/design` pass | Step 1d | Every view and panel in the epic (list below); no second UI gate |
| G1 | `security:plan-audit` (major), UI scope | Step 1d | Loopback bind, Host check on all methods (GET serves screenshots), path traversal, read-lib packaging, every UI write path: measure, enqueue, priorities, accept/reject, derive/freeze, rate with free text |
| G2 | `security:plan-audit`, third-party + Pantheon crawls | `pantheon-ui-calibration-configs`, `calibration-crawl-runs` | robots policy, enforced third-party profile (3000 ms floor), portunus dev-vault masking, local-only third-party screenshots, read-only in-page audits on third-party pages |
| G3 | `security:plan-audit`, credentials | Step 7 | Clerk test-user storageState via the founder's secure prompt under `ARIADNE_HOME/secrets/`; signed-in screenshot exposure |
| post | `performance:audit` (post-exec) | after execution | Screenshot I/O; checkpoint rewrite on endless crawls; audit seconds per state; suggester betweenness; read-time scoring on large tables; graph render (S3) |

**G1 view list (the single `/design` pass covers all of these):**
1. Crawl sets list, with unfinished-crawl and stale-scores badges
2. State detail with screenshot overlay and fold line
3. Viewport switcher and side-by-side compare
4. Metric-tree panel
5. States table, with Measure / re-measure action
6. App overview
7. Crawl progress and queue, with start/resume (enqueue)
8. Priorities editor
9. Features table with flows-mode results, including not-found
10. Flows table and Flow detail, including the joined-flow seam
11. Suggestions panel, including rejected suggestions
12. A11y and contrast overlays
13. Calibration-set inspector
14. Calibration review, with derive and freeze actions
15. SEQ rating prompt
16. People's-ease columns
17. Ratings and comments list, including orphaned ratings
18. Stretch: Visual A/B, App graph

Cross-cutting rules for every view: axe-clean Ariadne UI, a colourblind-safe score scale with a legend, and "basic average" / "uncalibrated" labelling.

---

## 2. Vertical Slice Plan

## Step 1a: Thin real proof: host rule + v2 capture + one raw leaf (Slices 0, 1, 3 skeleton)

WHAT WORKS AFTER THIS STEP:
  Under `scripts/env.sh`, `ariadne crawl` on the fixture at desktop writes a v2 snapshot with a
  full-page WebP per state. `ariadne measure runs/<id>` writes a raw `scores.json` (the
  "interactive controls" leaf, fold and page, plus an empty `app` block) and prints states ranked
  by it through `src/read`. Re-measuring after a resume is refused as stale. Nothing is written
  outside `/pantheon`.

LAYERS TOUCHED:
  L10: `src/lock.ts:8` resolution `ARIADNE_LOCK → ARIADNE_HOME → ~`; `scripts/env.sh`; sandbox-HOME guard
  L2:  SCHEMA_VERSION 2 with the full §3b #1 field list (nullable), `RiskKind` + `robots`/`excluded`,
       `SQL_SCHEMA`, `docs/graph-schema.md`
  L1:  screenshot in `addState()` (`src/crawler.ts:452`, call sites :285/:682); `settle()` sleep
       (:377) moved before actions; WebP, PNG above 16,383 px; masks; `stats.screenshotSec`
  L7:  `src/read/` core: list snapshots, load graph, `screenshotPath()` with runs-root confinement
  L4:  `src/measure/` skeleton: raw member `scores.json` + `scores.sqlite` (graph hash, measure
       config hash, no curves), staleness refusal, one leaf
  L6:  `ariadne measure <run-dir>`; `summarize` reads v2
  L11: D4 amended (lock resolution, "only crawls take the lock")

NOT YET:
  - presets, crawl sets, `auto`; structure facts; robots; UI; curves, tree, families

VERIFIED BY:
  - node:test: v2 JSON + SQLite round-trip of every field including nulls; v1 rejected
  - Fixture crawl: one screenshot per new state; sampled boxes fall inside the image; password
    masked; risky controls unpressed; mutating requests aborted (crawl-safety)
  - Guard: sandbox `HOME` empty after `npm test`; `measure` runs while another process holds the lock
  - measure: ranking matches hand counts; stale graph refused; `npm run typecheck`

COMMIT REPRESENTS: Schema v2 with screenshots, host-rule environment, and a first raw leaf end to end

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| host-rule-env | 1d | [] | crawl-safety (lock/politeness); D4 amended |
| schema-v2-contract | 1.5d | [host-rule-env] | snapshot-schema-sync; full §3b #1 list; no v3 this epic |
| screenshot-capture | 1.5d | [schema-v2-contract] | crawl-safety; performance:audit |
| read-lib-core | 1d | [schema-v2-contract] | |
| measure-skeleton | 1.5d | [read-lib-core] | pins raw scores.json member contract + `app` block |

---

## Step 1b: One crawl policy: fixture app v2, structure facts, robots.txt, excluded edges (Slice 1)

BUILDS ON: Step 1a
WHAT WORKS AFTER THIS STEP:
  The fixture app has every planted feature. Each crawled state records its landmarks, list/table
  group and nav membership, and step markers. Every crawl honours `robots.txt`: disallowed
  navigations are aborted in the request interceptor, and disallowed or excluded links appear as
  blocked edges (`risk: 'robots'` / `'excluded'`) instead of vanishing.

LAYERS TOUCHED:
  L10: fixture app v2 (required form, 3-step wizard → Publish, dead end, hub, tall page, low-contrast
       block, small tap targets, 900 px breakpoint, landmarks, lists/tables, nav subtrees,
       "Create …" dialog, planted a11y and style issues, robots.txt + Disallow + JS navigation +
       5xx variant, an excluded route behind a page with no other exits, exemplar fixture site)
  L1:  `collect.js` structure facts; `src/crawl/robots.ts`; enforcement in `context.route('**/*')`
       (`src/crawler.ts:239`) for navigation requests; `candidateActions()` (:90, :110) records
       robots and excluded hrefs as blocked edges; `respectRobots` + `robotsOptOutReason`
  L2:  `landmarks`, `groupId`, `navLandmark`, `stepMarkers`, `Snapshot.robots` populated
  L11: D11 (robots.txt for every target; excluded edges recorded)

NOT YET:
  - presets / crawl sets; style + contrast samples (5b/5a); third-party batch (6a)

VERIFIED BY:
  - Structure facts match a hand-written list per fixture page
  - Robots: the disallowed route is never fetched (fixture request log), including via JS
    navigation; 5xx → nothing crawled; 4xx → all allowed; `Crawl-delay` raises the delay;
    opt-out without a reason fails validation
  - Excluded route recorded as a blocked edge; that state no longer looks like an unexplained dead end
  - crawl-safety checklist on every change

COMMIT REPRESENTS: Structure facts plus robots.txt and excluded routes recorded as blocked edges

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| fixture-app-v2 | 1.5d | [schema-v2-contract] | all planted features up front |
| collector-structure-facts | 1.5d | [schema-v2-contract, fixture-app-v2] | crawl-safety (collect.js); feeds Groupings, features, suggester |
| robots-txt-respect | 2d | [schema-v2-contract, fixture-app-v2] | crawl-safety; D11; interceptor enforcement |
| excluded-route-edges | 0.5d | [schema-v2-contract, fixture-app-v2] | crawl-safety; decision: record, don't drop |

---

## Step 1c: Viewports, crawl sets and the flayr re-crawl (Slice 1)

BUILDS ON: Step 1b
WHAT WORKS AFTER THIS STEP:
  `ariadne crawl --viewports desktop,tablet,mobile` (or `WxH[,touch]`, or `auto`) produces a
  crawl set; `ariadne breakpoints <url>` finds the fixture's 900 px band; `ariadne measure
  <crawl-set>` writes member raw scores plus `scores-set.json`. The flayr signed-out crawl set
  (3 viewports, robots honoured or opted out with a recorded reason) runs on dragon in chunks
  under the documented manual schedule (the run queue arrives in 2a), with a `docs/runs/` summary.

LAYERS TOUCHED:
  L3:  presets (desktop 1440x900, tablet 768x1024 touch, mobile 390x844 touch, `phone` alias),
       `src/crawl/breakpoints.ts`, `src/crawl/crawl-set.ts`, `runs/sets/<setId>/set.json`
  L2:  `viewport.class`, `crawlSet`; set-level `scores-set.json`
  L4/L6: `measure <crawl-set>`
  L11: D9; `docs/runs/` summary with per-step timings

NOT YET:
  - UI; modes, frontier and queue (crawl is still BFS/`bounded`); audits and styles stay null

VERIFIED BY:
  - Crawl set groups 3 snapshots under one lock and one id; custom WxH honoured; `auto` finds 900 px
    from same-origin sheets and via `matchMedia` probes when sheets are cross-origin
  - Set-level file lists member hashes; the wizard Publish never pressed at any viewport
  - Manual on dragon: flayr set started via `env.sh`; timings recorded to size chunk budgets

COMMIT REPRESENTS: Configurable viewports and crawl sets; flayr signed-out re-crawl at 3 viewports

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| viewport-presets-crawl-sets | 2d | [screenshot-capture] | D9; crawl-safety (politeness per set) |
| breakpoints-auto | 1d | [viewport-presets-crawl-sets, fixture-app-v2] | |
| measure-crawl-set-input | 1d | [measure-skeleton, viewport-presets-crawl-sets] | set-level scores file |
| flayr-signed-out-recrawl | 0.5d + wall time | [viewport-presets-crawl-sets, collector-structure-facts, robots-txt-respect, excluded-route-edges] | manual schedule doc; performance:audit data |

---

## GATE G1: `ui:major` design pass + `security:plan-audit` (UI scope)

Resolve before Step 1d. One `/design` pass covers every view in the G1 list above. The security review signs off the UI surface and all UI write paths. Gate item: `ui-design-pass` (design, depends_on: []), linked to the escalation by the orchestrator.

---

## Step 1d: UI shell (Slice 1)

BUILDS ON: Step 1c, Step 1a, Gate G1
WHAT WORKS AFTER THIS STEP:
  `ariadne ui` serves a loopback-only, axe-clean app listing the fixture and flayr crawl sets,
  with unfinished-crawl and stale-scores badges. State detail shows the screenshot with the
  control-box overlay and a fold line, and a viewport switcher jumps to the "same route" in other viewports.

LAYERS TOUCHED:
  L8:  `ui/` Next.js 16 standalone after `portunus/ui`: `proxy.ts` Host check on ALL methods,
       `lib/host-guard.ts`, bind test, screenshot route via the read lib, Playwright e2e with a stub
       `ariadne` and an axe scan on every page
  L7:  read-lib packaging for the UI: `ui/next.config.mjs` `outputFileTracingRoot` = repo root +
       external-dir support; `ui/tsconfig.json` paths `@ariadne/read` + `allowImportingTsExtensions`;
       `sameRoute()`, crawl-set status
  L6:  `ariadne ui`
  L10: Next/npm/Playwright caches under `/pantheon`
  L11: D8 (UI data access + packaging decision; workspace fallback recorded)

NOT YET:
  - scores in the UI; UI write actions (first in 2b)

VERIFIED BY:
  - e2e on a production standalone build (proves `src/read` was traced into the build): every view
    renders fixture data; overlay boxes align; fold line at viewport height; axe: zero violations
  - Bind test (127.0.0.1 only); GET with a non-loopback Host → 403; `../` screenshot ids → 404
  - Manual: browse the flayr set across viewports

COMMIT REPRESENTS: Ariadne UI shell: crawl sets with badges, state detail with overlay, viewport switcher

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| ui-scaffold-guards | 2d | [read-lib-core] | gated by G1; acceptance includes axe-clean e2e |
| ui-read-lib-bridge | 1d | [ui-scaffold-guards, read-lib-core] | next.config tracing; fallback = `packages/read` workspace |
| ui-crawl-sets-list | 1d | [ui-read-lib-bridge, measure-crawl-set-input] | unfinished + stale badges |
| ui-state-detail | 2d | [ui-crawl-sets-list, screenshot-capture] | |
| ui-viewport-switcher | 1d | [ui-state-detail, viewport-presets-crawl-sets] | "same route", not "same state" |

---

## Step 2a: Priority frontier, modes, run queue (Slice 2)

BUILDS ON: Step 1c
WHAT WORKS AFTER THIS STEP:
  The crawler explores in a deterministic priority order; the same inputs give the same crawl, and
  `bounded` with no priorities reproduces today's BFS. `State.depth` is the min hops found so far.
  `--mode full` ignores the 200 / 6 / 1800 DEFAULTS and runs per-chunk budgets with optional
  overall caps until the frontier is empty, with `maxDepth` only a priority penalty.
  `ariadne queue add|list|run` serializes long crawls under the one lock. flayr signed-out
  full-mode chunks run from the queue on dragon.

LAYERS TOUCHED:
  L4:  `src/measure/matcher.ts` StateMatcher (live + stored evaluation, joined-flow segments)
  L12: `configs/<target>.measure.json` and `priorities.json` schemas
  L3:  `src/crawl/frontier.ts` replacing the FIFO (`src/crawler.ts:146`, `loop()` :556); checkpoint v2;
       mode/budget table (D10); depth = min hops, re-keying; `reach()` replay guard (:493) decoupled
       from `maxDepth`; `src/crawl/queue.ts` + one-worker runner
  L2:  `Snapshot.mode`, `configHash` populated
  L6:  `--mode`, `--priority`, `--session-limit` required for full, `--total-states`, `--total-time`, `queue …`
  L11: D10; D4 amended (queue, lock policy)

NOT YET:
  - overlay and UI for priorities/progress (2b); flows mode (2c)

VERIFIED BY:
  - Determinism: two identical fixture crawls give the same state order; a priority reorders it;
    `bounded` + no priorities equals the v1 BFS order on the fixture
  - Depth: a shorter path found later lowers `State.depth`; queued entries re-keyed
  - Full mode: the fixture frontier empties across forced chunks with DEFAULTS unchanged in config
    (200/6/1800 not applied); optional overall caps stop it; per-route cap, `excludeRoutes` and
    robots still hold
  - Queue: two jobs run one after another; `measure` and `rate` run while a job holds the lock
  - Resume mid-frontier equals an uninterrupted run

COMMIT REPRESENTS: Deterministic best-first frontier, defined mode/budget/depth semantics, and a run queue

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| statematcher-flow-config | 1d | [schema-v2-contract] | contract pulled forward from Slice 4 |
| priority-frontier | 2d | [statematcher-flow-config] | D10; crawl-safety; performance:audit (checkpoint size) |
| depth-semantics-best-first | 1d | [priority-frontier] | min hops so far; soft maxDepth; replay guard |
| crawl-mode-full | 1.5d | [depth-semantics-best-first] | per-chunk + optional overall caps; crawl-safety |
| crawl-run-queue | 1.5d | [crawl-mode-full] | only crawls lock; job status files |
| flayr-signed-out-full-chunks | 0.5d + wall time | [crawl-run-queue, flayr-signed-out-recrawl] | queued chunks under load limits |

---

## Step 2b: Overlay, priorities editor, crawl progress (Slice 2)

BUILDS ON: Step 2a, Step 1d
WHAT WORKS AFTER THIS STEP:
  `ariadne priorities set` (or the UI's Priorities editor) writes the target overlay
  `ARIADNE_HOME/targets/<target>/overlay.json`, and a running crawl re-reads it at its next
  checkpoint and re-scores the frontier. The Crawl progress view shows the running chunk,
  frontier size, coverage and the queue, and can start or resume a crawl set by enqueueing it.

LAYERS TOUCHED:
  L12: overlay format (priorities, accepted flows, suggestion status by id), atomic writes
  L3:  overlay re-read at each checkpoint (`overlayHash`)
  L6:  `priorities list|set|rm`
  L7:  `loadOverlay`, `loadQueue`, `loadProgress`
  L8:  Priorities editor; Crawl progress + enqueue action (UI → CLI spawn)

NOT YET:
  - accepted flows in the overlay (4b); features (2c)

VERIFIED BY:
  - A priority set mid-crawl changes the fixture frontier order at the next checkpoint
  - The UI writes no tracked file (git status clean after e2e); cross-origin POST → 403
  - e2e (axe-clean): editor round-trips through the stub CLI; progress view shows a stub job

COMMIT REPRESENTS: Live priorities through an uncommitted overlay, with progress and enqueue in the UI

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| target-overlay-cli | 1.5d | [priority-frontier] | §3b #8; crawl-safety (re-read in loop) |
| ui-priorities-editor | 1d | [target-overlay-cli, ui-crawl-sets-list] | security (UI write path) |
| ui-crawl-progress | 1.5d | [crawl-run-queue, ui-crawl-sets-list] | enqueue action; security |

---

## Step 2c: Feature inventory + `--mode flows` (Slice 2)

BUILDS ON: Step 2a, Step 1b, Step 1d
WHAT WORKS AFTER THIS STEP:
  After a crawl, `features.json` lists the fixture's features with coverage. `--mode flows` walks
  straight to a declared flow's `to` (the wizard's Publish step), falling back to expanding the
  goal's live route-prefix feature, and writes `walkthroughs.json`. The Features view ranks
  features and shows each flow as reached or **not found**. `--mode full --flows-first` runs
  walkthroughs, then keeps mapping.

LAYERS TOUCHED:
  L4:  `src/measure/features.ts` (id = route prefix + nav label; the same function serves the live
       approximation)
  L3:  flow-goal heuristic; `--mode flows`; fallback; `--flows-first`; `walkthroughs.json`
  L7/L8: `loadFeatures`, `loadWalkthroughs`; Features view with flows-mode results

NOT YET:
  - suggestions; flow measurement

VERIFIED BY:
  - Features match a hand list with stable ids across two crawls
  - Flows mode reaches the Publish step in fewer explored states than full mode; an unreachable
    declared flow is reported "not found" and shown in the view
  - e2e (axe-clean): sort by state count and coverage

COMMIT REPRESENTS: Feature inventory and goal-directed walkthroughs with not-found reporting

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| feature-inventory | 1.5d | [read-lib-core, collector-structure-facts] | §3b #9 |
| crawl-mode-flows | 2d | [depth-semantics-best-first, feature-inventory] | includes `--flows-first`; crawl-safety |
| ui-features-view | 1d | [feature-inventory, crawl-mode-flows, ui-crawl-sets-list] | flows-mode results incl. not found |

---

## Step 3a: Curves, read-time tree, Items, Groupings, States table (Slice 3)

BUILDS ON: Step 1d, Step 1b
WHAT WORKS AFTER THIS STEP:
  `ariadne measure` stores every Items and Groupings leaf (fold and page) as raw values. The
  States table sorts fixture and flayr states by any raw leaf, with viewport/scope toggles,
  group-by-route and a colourblind-safe encoding with a legend. Family and complexity columns
  read "not yet calibrated". The UI can trigger Measure / re-measure, and the stale badge clears.
  The read-time tree is proven with a test-only curves file.

LAYERS TOUCHED:
  L4:  `src/measure/curves.ts` (Lighthouse port, Apache-2.0 header, inverted; clamped linear);
       `src/measure/tree.ts` as a pure read-time function; `leaves/items.ts`, `leaves/groupings.ts`
  L7:  `loadScores(id, { curves })` applies the tree at read time
  L8:  States table; Measure action (job id + polling)
  L11: D7; `docs/measure.md` leaf catalogue

NOT YET:
  - Levels, Connectivity, coverage, app overview; production curves (6b)

VERIFIED BY:
  - getLogNormalScore parity with Lighthouse's own examples
  - Tree: unweighted means; non-applicable leaf excluded; failing leaf → null family; no curves →
    `uncalibrated`; switching curves files changes scores without re-measuring
  - Each Items/Groupings leaf on hand-built fixture pages, both scopes
  - e2e (axe-clean): sort, toggles, legend; Measure action clears the stale badge

COMMIT REPRESENTS: Read-time metric tree with Items and Groupings and a sortable States table

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| curves-lognormal | 1d | [measure-skeleton] | Apache-2.0 header kept |
| metric-tree-rollup | 2d | [curves-lognormal, read-lib-core] | D7; read-time scoring; performance:audit |
| leaves-items | 2d | [metric-tree-rollup, fixture-app-v2] | |
| leaves-groupings | 1.5d | [metric-tree-rollup, collector-structure-facts] | |
| ui-states-table | 2d | [ui-crawl-sets-list, metric-tree-rollup] | colourblind-safe encoding from here on |
| ui-measure-action | 1d | [ui-states-table] | security (UI write path) |

---

## Step 3b: Levels, Connectivity, coverage, tree panel, App overview (Slice 3)

BUILDS ON: Step 3a, Step 2c
WHAT WORKS AFTER THIS STEP:
  Levels and Connectivity per state, plus app-level compactness, stratum and share at levels ≥ k
  in the member `app` block, each with coverage flags and "complete by feature". State detail
  shows the metric-tree panel. The App overview shows per-app structure and completeness by
  feature. The States table compares viewports side by side.

LAYERS TOUCHED:
  L4:  `leaves/levels.ts`, `leaves/connectivity.ts` (graphology; robots/excluded edges not
       traversable and not counted as unexplained dead ends), `coverage.ts`
  L8:  metric-tree panel; viewport compare; App overview
  L11: grill V1 (discovery depth vs Levels)

NOT YET:
  - flows / Path cost; token drift on the overview (5b); calibrated scores

VERIFIED BY:
  - Hand-built graphs: levels, dead ends only on complete states, compactness/stratum hand-computed
  - Partial-crawl fixture: unexplored states flagged, not counted as dead ends (grill H1)
  - e2e (axe-clean): tree drill-down; overview figures equal `app` block values; side-by-side views

COMMIT REPRESENTS: Structural families with coverage flags, a drillable tree and an App overview

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| leaves-levels-connectivity | 2d | [metric-tree-rollup, excluded-route-edges] | |
| coverage-flags | 1d | [leaves-levels-connectivity, feature-inventory] | complete-by-feature |
| ui-metric-tree-panel | 1d | [ui-state-detail, metric-tree-rollup] | |
| ui-viewport-compare | 1d | [ui-states-table, ui-viewport-switcher] | |
| ui-app-overview | 1.5d | [coverage-flags, ui-crawl-sets-list] | extended in 5b with token drift |

---

## Step 4a: Flows + engine A path cost (Slice 4)

BUILDS ON: Step 3b, Step 2a
WHAT WORKS AFTER THIS STEP:
  Automatic flows to every state and config flows (StateMatchers `from`/`to`/`via`, joined
  segments with a declared seam) are resolved and timed by engine A (KLM / touch-KLM, Fitts,
  scroll, M, choice time). The Flows table and Flow detail (step thumbnails, operator breakdown,
  blocked last control, seam marker) compare viewports.

LAYERS TOUCHED:
  L4:  `flows.ts` (cheapest of many, blocked last step, joined segments); `engines/` with
       `PathCostEngine` + engine A; Dijkstra approx → exact re-time; fewest hops; Path cost leaves
  L8:  Flows table, Flow detail
  L11: `docs/flows.md`

NOT YET:
  - suggestions; engine B (S1)

VERIFIED BY:
  - Matcher precedence, cheapest-of-many, blocked last step, auto flow to every state, a joined
    two-segment fixture flow summed with its seam shown
  - KLM/Fitts/scroll on hand-computed paths; touch-KLM on mobile
  - e2e (axe-clean): wizard flow with Publish highlighted as blocked

COMMIT REPRESENTS: Flows with engine A path cost and the Flows UI

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| flows-resolve | 1.5d | [statematcher-flow-config, leaves-levels-connectivity] | joined flows (§3b #4) |
| path-cost-engine-a | 2d | [flows-resolve] | interface pinned for S1 |
| path-selection-leaves | 1.5d | [path-cost-engine-a] | Path cost family |
| ui-flows | 2d | [path-selection-leaves, ui-states-table] | |

---

## Step 4b: Suggestions + accept loop (Slice 4)

BUILDS ON: Step 4a, Step 2b, Step 2c
WHAT WORKS AFTER THIS STEP:
  During a crawl, the crawler (the single writer) appends suggestions to `suggestions.json`, with
  ids stable across viewports, and the CLI prints them as they appear. `ariadne flows
  accept|reject <id> [--priority n]` (or the Suggestions panel) records status and accepted flows
  in the overlay; the running crawl picks them up at its next checkpoint. The panel dedupes across
  the set's viewports and lists rejected suggestions. `ariadne flows export` writes accepted flows
  into the committed `configs/<target>.measure.json` when a person runs it.

LAYERS TOUCHED:
  L4:  `suggest.ts` (rules, rank, cap, stable id = hash(`to` matcher + featureId))
  L1:  suggester hook per new state
  L6:  `flows list|accept|reject|export`
  L7:  `loadSuggestions(setId)`: merge, dedupe, join overlay status
  L8:  Suggestions panel + rejected list

NOT YET:
  - accessibility and consistency families

VERIFIED BY:
  - Each rule fires on its planted fixture page; duplicates collapse within a run and across viewports
  - Accept during a running fixture crawl changes the frontier at the next checkpoint
  - `suggestions.json` is never written by the CLI or UI (single writer); `flows export` output validates
  - e2e (axe-clean): accept/reject via the stub CLI; rejected list; cross-origin POST → 403
  - crawl-safety: the suggester never presses anything

COMMIT REPRESENTS: Rule-based flow suggestions with an overlay-backed accept loop feeding the live crawl

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| flow-suggester | 2d | [statematcher-flow-config, feature-inventory, leaves-levels-connectivity, collector-structure-facts] | crawl-safety; performance:audit (betweenness per state) |
| flows-accept-cli | 1.5d | [flow-suggester, target-overlay-cli] | includes `flows export` |
| ui-suggestions-panel | 1.5d | [flows-accept-cli, ui-features-view] | rejected list; security (UI write path) |

---

## Step 5a: Accessibility family (Slice 5)

BUILDS ON: Step 3b
WHAT WORKS AFTER THIS STEP:
  With `--audits on`, each state captures axe-core and IBM checker violations (kept separate),
  contrast samples with WCAG 2 + APCA failures, and tap targets under 24/44 px on touch viewports.
  The Accessibility family appears in the tree and tables, with overlays on the screenshot.

LAYERS TOUCHED:
  L1:  in-page audits, read-only, `stats.auditSec`; contrast samples
  L2:  `State.audits`, `contrastSamples` populated
  L4:  `leaves/accessibility.ts`
  L8:  overlays; per-engine columns

NOT YET:
  - Design consistency; calibration

VERIFIED BY:
  - Both engines report the fixture's planted violations; the contrast block fails; tiny targets
    are flagged only on touch viewports
  - crawl-safety: audits add no network writes and press nothing; audit seconds are in the budget
  - e2e (axe-clean): overlay boxes align with planted elements

COMMIT REPRESENTS: In-crawl accessibility audits (two engines) as a scored family with overlays

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| a11y-engines-audits | 2d | [fixture-app-v2, screenshot-capture] | crawl-safety; performance:audit |
| contrast-tap-targets | 1.5d | [a11y-engines-audits] | |
| family-accessibility | 1.5d | [contrast-tap-targets, metric-tree-rollup, ui-metric-tree-panel] | includes overlays |

---

## Step 5b: Design consistency family (Slice 5)

BUILDS ON: Step 3b
WHAT WORKS AFTER THIS STEP:
  The collector samples computed styles per state, and `css-analyzer` adds app-wide token counts.
  The Design consistency family ranks states, and the App overview gains token drift.

LAYERS TOUCHED:
  L1:  style sampling in `collect.js`, `stats.styleSec`
  L2:  `State.styles` populated
  L4:  `leaves/consistency.ts`; `@projectwallace/css-analyzer`; `app` block token drift
  L8:  columns, tree entries, App overview extension

NOT YET:
  - calibration

VERIFIED BY:
  - The fixture's inconsistent page scores above its consistent twin (hand counts)
  - crawl-safety assertions unchanged; e2e overview shows token drift (axe-clean)

COMMIT REPRESENTS: Design consistency family from sampled computed styles

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| style-sampling | 1.5d | [fixture-app-v2, schema-v2-contract] | crawl-safety |
| family-design-consistency | 2d | [style-sampling, metric-tree-rollup, ui-app-overview] | includes overview token drift |

---

## GATE G2: `security:plan-audit` (third-party + Pantheon calibration crawls)

Sign off before `pantheon-ui-calibration-configs` and `calibration-crawl-runs` run against real targets. Scope: the robots policy, the enforced third-party profile, portunus masking, local-only third-party screenshots, and read-only audits on third-party pages.

---

## Step 6a: Calibration crawl set: exemplar batch, Pantheon UIs, inspector (Slice 6)

BUILDS ON: Step 5a, Step 5b, Step 2a, Step 3b, Gate G2
WHAT WORKS AFTER THIS STEP:
  `ariadne exemplars crawl` enqueues the curated set (≥ 30 sites in `configs/exemplars/*.json`,
  tagged `exemplar: good`). The queue walks them one site at a time: signed-out, a few pages each,
  politeness floor 3000 ms, robots forced on, audits on, resumable, with robots-disallowed sites
  skipped. The Pantheon UIs (portunus dev vault with masks, mnemosyne, heimdall) and flayr
  signed-out are crawled with audits and styles. The calibration-set inspector shows the batch
  manifest (done / failed / robots-skipped) and the exemplar list with filters.

LAYERS TOUCHED:
  L3:  `src/crawl/exemplars.ts` (enforced third-party profile, batch manifest) as a queue job
  L2:  `Snapshot.exemplar`
  L12: `configs/exemplars/*.json` (category + rationale per site), Pantheon UI configs
  L6:  `exemplars list|crawl`
  L7/L8: `loadBatchManifest`; calibration-set inspector
  L11: `docs/calibration.md`; `docs/runs/` summaries

NOT YET:
  - deriving anchors (6b)

VERIFIED BY:
  - Batch on the two fixture "sites": strictly sequential; a `storageState` in an exemplar config is
    rejected; budget/politeness overrides ignored; a failing site doesn't stop the batch; resume
    skips done sites; robots-disallowed site listed as skipped
  - crawl-safety checklist; e2e (axe-clean) inspector filters
  - Manual on dragon: portunus screenshots show masked secrets

EXIT CRITERION (for `calibration-crawl-runs`, not full completion):
  - flayr signed-out: per viewport, ≥ 80 % of discovered states `complete`, or 10 completed
    full-mode chunks, whichever comes first
  - Pantheon UIs: frontier empty, or the same rule
  - exemplars: ≥ 30 sites `done` (not failed or robots-skipped) at all 3 viewports

COMMIT REPRESENTS: A polite, queued exemplar + Pantheon calibration crawl set with an inspector

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| exemplar-crawl-batch | 2d | [robots-txt-respect, viewport-presets-crawl-sets, crawl-mode-full, crawl-run-queue] | crawl-safety; enforced profile |
| exemplar-set-curation | 1.5d | [exemplar-crawl-batch] | ≥ 30 sites; drafting can start any time |
| pantheon-ui-calibration-configs | 1d | [viewport-presets-crawl-sets] | gated by G2; portunus masks |
| ui-calibration-set-inspector | 1d | [exemplar-crawl-batch, ui-crawl-sets-list] | |
| calibration-crawl-runs | 1d + long wall time | [exemplar-set-curation, pantheon-ui-calibration-configs, a11y-engines-audits, style-sampling, flayr-signed-out-full-chunks, coverage-flags] | gated by G2; exit criterion above |

---

## Step 6b: Derive, review and freeze `scoring-curves@1` (Slice 6)

BUILDS ON: Step 6a, Step 4a
WHAT WORKS AFTER THIS STEP:
  From the UI or CLI, `ariadne curves derive --from <sets…> --name scoring-curves@1` sets every
  anchor (leaf × viewport class × scope): `simple` = the exemplar median, `typical` = the
  broad-set median. Each anchor records its sources, n and statistic; `exemplar-thin` flags mark
  thin anchors; inverted anchors are refused and reported; the fixture is never included. The
  founder reviews distributions in the UI and freezes. Because scoring happens at read time,
  every family and complexity column lights up immediately, labelled "basic average".

LAYERS TOUCHED:
  L4:  `src/measure/calibrate.ts`
  L6:  `curves derive|freeze`
  L8:  Calibration review with derive + freeze actions
  L11: `curves/CHANGELOG.md`; D7

NOT YET:
  - Visual anchors (S2 stays `uncalibrated` until `@2`, §3b #3)

VERIFIED BY:
  - Synthetic distributions: simple = exemplar median, typical = broad median; provenance recorded;
    inverted anchor refused; fixture sets rejected as inputs
  - A frozen version is immutable; scores change on curves selection without re-measuring
  - e2e (axe-clean): review view, derive and freeze through the stub CLI
  - Manual: founder sign-off

COMMIT REPRESENTS: scoring-curves@1 derived from exemplars + broad set, reviewed and frozen

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| calibration-derive | 2d | [metric-tree-rollup, exemplar-crawl-batch, leaves-items, leaves-groupings, leaves-levels-connectivity, path-selection-leaves, family-accessibility, family-design-consistency] | buildable on fixture-like test sets while 6a runs |
| ui-calibration-review | 1.5d | [calibration-derive, ui-states-table] | derive action; security (UI write path) |
| curves-freeze-v1 | 0.5d | [calibration-crawl-runs, ui-calibration-review] | founder review |

---

## Step 6c: People's ratings (Slice 6)

BUILDS ON: Step 4a, Step 2c (runs alongside 6a/6b)
WHAT WORKS AFTER THIS STEP:
  Anyone can rate a flow, feature or state with the SEQ (1–7) and an optional comment, under a
  free-text rater name the browser remembers. Ratings are stored in
  `ARIADNE_HOME/ratings/<target>.jsonl` with stable ids (stable while the screen is unchanged)
  plus route + title as a fallback key. Tables show people's ease (mean, n) beside complexity.
  A Ratings list shows comments and any orphaned ratings. `ariadne ratings export` writes a
  committable copy to `data/ratings/`.

LAYERS TOUCHED:
  L5:  `src/ratings/` (store, validation, fallback re-attach, orphan detection, export)
  L6:  `rate`, `ratings export`
  L7:  `loadRatings` (aggregates, re-attached, orphaned)
  L8:  SEQ prompt (rater name in localStorage, wrapped in try/catch), people's-ease columns,
       ratings/comments list

NOT YET:
  - using ratings to fit anything

VERIFIED BY:
  - Store: append-only; seq range, length bounds; a re-signed state re-attaches by route + title;
    an unmatched rating is listed as orphaned, never dropped; export carries rater names only
  - e2e (axe-clean): rating through the stub CLI; name remembered across reloads; n shown; orphan listed

COMMIT REPRESENTS: SEQ ratings per flow/feature/state beside computed complexity, with orphan handling

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| ratings-store-cli | 1.5d | [feature-inventory, flows-resolve] | §3b #10; includes export |
| ui-seq-rating | 1.5d | [ratings-store-cli, ui-flows, ui-features-view] | security (free-text write path) |
| ui-peoples-ease | 1d | [ui-seq-rating, ui-states-table] | |
| ui-ratings-list | 1d | [ratings-store-cli, ui-crawl-sets-list] | comments + orphaned |

---

## GATE G3: `security:plan-audit` (credentials) + founder secure prompt

Sign off on storageState handling before Step 7. Ask the founder early (around Step 4) so the credential is ready, but store it only after G3.

---

## Step 7: Signed-in flayr (Slice 7)

BUILDS ON: Steps 4b, 5a, 5b, 6b, 6c, Gate G3
WHAT WORKS AFTER THIS STEP:
  The four key flows are declared. Three are signed-in (connect an ad account, build a campaign,
  invite a teammate). "Sign up → first post" is a joined flow: a signed-out dev sign-up segment
  ending at the blocked submit, a declared role seam, then a signed-in first-post segment ending
  at the blocked Publish. Queued `--mode flows` runs walk them on dev.flayr.social at desktop,
  tablet and mobile. Then `--mode full --flows-first` chunks run from the queue on dragon,
  suggestions are accepted as they appear, everything is scored against scoring-curves@1, and
  SEQ ratings are collected. The founder judges whether the rankings match flayr.

LAYERS TOUCHED:
  L12: `configs/flayr-dev-signed-in.json`, a signed-out dev config for the sign-up segment,
       `configs/flayr.measure.json` (4 flows, joined sign-up), storageState under `ARIADNE_HOME/secrets/`
  L3/L1: queued chunks with audits and styles at 3 viewports
  L11: `docs/runs/` signed-in summaries (no secrets, no signed-in screenshots committed)

NOT YET:
  - see Deferred

VERIFIED BY:
  - The secret never appears in logs, graph.json, errors or git status (test + grep)
  - Each flow reached or reported "not found"; last steps blocked (Publish, Invite, Connect); the
    sign-up seam is shown, not crawled
  - crawl-safety: test account on dev only; mutating requests aborted
  - Manual: founder review per viewport and scope; SEQ on the four flows

COMMIT REPRESENTS: Signed-in flayr crawled, measured and rated on its four key flows

STORIES:
| id | est | depends_on | notes |
|---|---|---|---|
| signed-in-credential-store | 1d | [host-rule-env] | gated by G3; crawl-safety (storageState) |
| flayr-signed-in-config-flows | 1d | [signed-in-credential-store, statematcher-flow-config, flows-resolve] | joined sign-up flow (§3b #4) |
| flayr-signed-in-flows-crawl | 1d + wall time | [flayr-signed-in-config-flows, crawl-mode-flows, target-overlay-cli, crawl-run-queue, a11y-engines-audits, style-sampling] | crawl-safety |
| flayr-signed-in-full-measure-review | 1.5d | [flayr-signed-in-flows-crawl, curves-freeze-v1, ui-peoples-ease, ui-suggestions-panel] | |

---

## Step S1 (stretch): Cogulator engine B

BUILDS ON: Step 4a
WHAT WORKS AFTER THIS STEP: Cogulator times the same flow paths behind `PathCostEngine`, and Flow detail shows A and B side by side.
LAYERS TOUCHED: L4 `engines/cogulator.ts` (git dependency); L8 A/B columns.
NOT YET: engine-picked paths (both engines time the shared path, grill H5).
VERIFIED BY: shared fixture paths give two timings; otherwise a spike report if it can't run headless under tsx.
COMMIT REPRESENTS: Engine B A/B on flow timings (or a documented spike result)

| id | est | depends_on | notes |
|---|---|---|---|
| cogulator-engine-b-spike | 2d timebox | [path-cost-engine-a] | droppable |
| ui-engine-ab | 1d | [cogulator-engine-b-spike, ui-flows] | |

## Step S2a (stretch): Visual step scaffold + AIM port

BUILDS ON: Step 1a
WHAT WORKS AFTER THIS STEP: `measure-visual/` (pinned `uv`, venv and cache under `/pantheon`) runs ported AIM m4/m7/m8/m21/m22 + colourfulness over fixture screenshots and writes JSON per state and scope.
LAYERS TOUCHED: L9; L10 `env.sh` (`UV_CACHE_DIR`).
NOT YET: engine B; integration into scores.
VERIFIED BY: pytest via `uv run`; fidelity on AIM sample images where available.
COMMIT REPRESENTS: AIM visual metrics ported to a pinned uv project

| id | est | depends_on | notes |
|---|---|---|---|
| measure-visual-uv-project | 1.5d | [host-rule-env, screenshot-capture] | host rule |
| aim-port-metrics | 2d | [measure-visual-uv-project] | |

## Step S2b (stretch): Visual family + A/B

BUILDS ON: Step S2a, Step 3b
WHAT WORKS AFTER THIS STEP: `ariadne measure --visual` adds raw Visual leaves (fold and page crops), with `visual-clutter` as engine B for m7/m8 and an A/B view. Visual stays `uncalibrated` until `@2`.
LAYERS TOUCHED: L9, L4, L6, L8.
NOT YET: Visual anchors (a later `scoring-curves@2`).
VERIFIED BY: both engines on fixture screenshots; raw leaves present in scores.json; e2e A/B view (axe-clean).
COMMIT REPRESENTS: Visual clutter family with AIM vs visual-clutter A/B

| id | est | depends_on | notes |
|---|---|---|---|
| visual-clutter-engine-b | 1d | [measure-visual-uv-project] | |
| measure-visual-family-cli | 1d | [aim-port-metrics, visual-clutter-engine-b, metric-tree-rollup] | |
| ui-visual-ab | 1d | [measure-visual-family-cli, ui-metric-tree-panel] | |

## Step S3 (stretch): App graph view

BUILDS ON: Step 3b, Step 1d
WHAT WORKS AFTER THIS STEP: Cytoscape + elkjs (in a worker) draw the app graph with route compound nodes, an inferred-edge toggle and focus+neighbourhood, coloured by any leaf, family or complexity on the colourblind-safe scale, with filters.
LAYERS TOUCHED: L8, L7.
NOT YET: Diff overlays, Guide.
VERIFIED BY: e2e on the fixture (axe-clean); manual on flayr (~500 nodes / 1.1k edges); performance:audit.
COMMIT REPRESENTS: Chart stage: coloured app graph view

| id | est | depends_on | notes |
|---|---|---|---|
| ui-graph-view | 2d | [ui-read-lib-bridge, leaves-levels-connectivity] | covered by G1; performance:audit |
| ui-graph-color-filter | 1.5d | [ui-graph-view, metric-tree-rollup] | |

---

## 3. Overlay Diagram

Use standard fenced ` ```mermaid ``` ` blocks per `hive/references/planning-format-contract.md §3`. `A --> B` means B depends on A. Each node lists the layers that step touches.

```mermaid
graph TD
accTitle: Overlay Diagram
accDescr: Vertical steps overlaid on the horizontal layers. Each node is a working, demoable step and names the layers it touches; an arrow from A to B means B depends on A. Gates G1, G2 and G3 are the pre-exec security and UI reviews. Stretch steps hang off the core without blocking it.
  step-1a["1a Thin proof<br/>L10 L2 L1 L7 L4 L6 L11"]
  step-1b["1b Fixture, structure facts, robots, excluded edges<br/>L10 L1 L2 L11"]
  step-1c["1c Viewports, crawl sets, flayr re-crawl<br/>L3 L2 L4 L6 L11"]
  gate-g1{{"G1 ui:major design pass (all views)<br/>+ security:plan-audit (UI)"}}
  step-1d["1d UI shell<br/>L8 L7 L6 L10 L11"]
  step-2a["2a Frontier, modes, depth, run queue<br/>L4 L12 L3 L2 L6 L11"]
  step-2b["2b Overlay, priorities, progress<br/>L12 L3 L6 L7 L8"]
  step-2c["2c Features + flows mode<br/>L4 L3 L7 L8"]
  step-3a["3a Curves, read-time tree, Items, Groupings<br/>L4 L7 L8 L11"]
  step-3b["3b Levels, Connectivity, coverage, overview<br/>L4 L8 L11"]
  step-4a["4a Flows + engine A<br/>L4 L8 L11"]
  step-4b["4b Suggestions + accept loop<br/>L4 L1 L6 L7 L8"]
  step-5a["5a Accessibility<br/>L1 L2 L4 L8"]
  step-5b["5b Design consistency<br/>L1 L2 L4 L8"]
  gate-g2{{"G2 security:plan-audit<br/>(third-party + Pantheon crawls)"}}
  step-6a["6a Exemplar batch, Pantheon UIs, inspector<br/>L3 L2 L12 L6 L7 L8 L11"]
  step-6b["6b Derive + freeze scoring-curves@1<br/>L4 L6 L8 L11"]
  step-6c["6c SEQ ratings<br/>L5 L6 L7 L8"]
  gate-g3{{"G3 security:plan-audit<br/>(credentials)"}}
  step-7["7 Signed-in flayr<br/>L12 L3 L1 L11"]
  step-s1["S1 Cogulator engine B<br/>L4 L8"]
  step-s2a["S2a uv project + AIM port<br/>L9 L10"]
  step-s2b["S2b Visual family + A/B<br/>L9 L4 L6 L8"]
  step-s3["S3 App graph view<br/>L8 L7"]

  step-1a --> step-1b
  step-1b --> step-1c
  step-1c --> gate-g1
  gate-g1 --> step-1d
  step-1c --> step-2a
  step-2a --> step-2b
  step-1d --> step-2b
  step-2a --> step-2c
  step-1d --> step-2c
  step-1d --> step-3a
  step-3a --> step-3b
  step-2c --> step-3b
  step-3b --> step-4a
  step-4a --> step-4b
  step-2b --> step-4b
  step-2c --> step-4b
  step-3b --> step-5a
  step-3b --> step-5b
  step-5a --> step-6a
  step-5b --> step-6a
  gate-g2 --> step-6a
  step-6a --> step-6b
  step-4a --> step-6b
  step-4a --> step-6c
  step-6b --> step-7
  step-6c --> step-7
  step-4b --> step-7
  gate-g3 --> step-7
  step-4a --> step-s1
  step-1a --> step-s2a
  step-s2a --> step-s2b
  step-3b --> step-s2b
  step-3b --> step-s3
```

Layer × step grid (● builds, ○ light touch / docs):

```
            │1a │1b │1c │1d │2a │2b │2c │3a │3b │4a │4b │5a │5b │6a │6b │6c │ 7 ║S1 │S2a│S2b│S3
────────────┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───┼───╫───┼───┼───┼───
L1 crawler  │ ● │ ● │ ○ │   │ ● │ ○ │ ● │   │   │   │ ● │ ● │ ● │   │   │   │ ○ ║   │   │   │
L2 schema   │ ● │ ● │ ● │   │ ● │   │ ● │ ○ │ ○ │   │ ○ │ ● │ ● │ ● │   │   │   ║   │   │   │
L3 orchestr │   │   │ ● │   │ ● │ ● │ ● │   │   │   │ ○ │   │   │ ● │   │   │ ● ║   │   │   │
L4 measure  │ ● │   │ ○ │   │ ● │   │ ● │ ● │ ● │ ● │ ● │ ● │ ● │   │ ● │   │   ║ ● │   │ ● │
L5 ratings  │   │   │   │   │   │   │   │   │   │   │   │   │   │   │   │ ● │   ║   │   │   │
L6 CLI      │ ● │   │ ● │ ● │ ● │ ● │ ○ │   │   │   │ ● │ ○ │   │ ● │ ● │ ● │   ║   │   │ ● │
L7 read lib │ ● │   │ ○ │ ● │ ○ │ ● │ ● │ ● │ ○ │ ○ │ ● │   │   │ ● │ ○ │ ● │   ║   │   │   │ ●
L8 UI       │   │   │   │ ● │   │ ● │ ● │ ● │ ● │ ● │ ● │ ● │ ● │ ● │ ● │ ● │   ║ ● │   │ ● │ ●
L9 python   │   │   │   │   │   │   │   │   │   │   │   │   │   │   │   │   │   ║   │ ● │ ● │
L10 fixture │ ● │ ● │ ○ │ ○ │ ○ │   │ ○ │ ○ │ ○ │ ○ │ ○ │ ○ │ ○ │ ○ │   │   │   ║   │ ○ │   │
L11 docs    │ ● │ ● │ ● │ ● │ ● │ ○ │ ○ │ ● │ ○ │ ● │ ○ │ ○ │ ○ │ ● │ ● │ ○ │ ● ║ ○ │ ○ │ ○ │ ○
L12 configs │   │ ○ │   │   │ ● │ ● │   │   │   │   │ ● │   │   │ ● │   │   │ ● ║   │   │   │
```

Each column is a commit-worthy, working state.

---

## 4. Deferred Items

```
DEFERRED (not in this epic's slice plan; design §1 "explicitly later" unless noted):
  - Combined weighted complexity heuristic: needs 5–10 metrics proven consistent and SEQ data
  - Recorded-run flows; code-derived routes (reading the target's source)
  - PostHog real-traffic weighting of edges and flows
  - Information-scent embeddings; LLM / UIClip judges (an A/B option later, never the baseline; D1)
  - Guide stage (walk users through flows; chat drives the UI)
  - Diff stage (release-to-release; raw stored scores are what it will diff)
  - Distribution → follow-up epic "ariadne-distribution", following the Portunus/Mnemosyne
    installer pattern: `scripts/install.sh` mirrored to `docs/install.sh` with a sync test (portunus),
    clone + npm install + `~/.local/bin` symlink for a no-build tsx project
    (`mnemosyne/scripts/install.sh`), Tauri shell (`portunus/ui/src-tauri`, `mnemosyne/src-tauri`;
    sidecar on a free port, `com.mdostal.ariadne`), `ariadne mcp`, and `ariadne agent init`
    (as `portunus/src/portunus/agent_setup.py`, `mnemosyne/bin/mnemosyne-agent.mjs`). The loopback
    web UI built here is what the Tauri shell will wrap.
  - Theme variants beyond the crawled default (a config dimension like viewports)
  - Using SEQ ratings to fit or validate anything (this epic only collects them)
  - Signed-in exemplars for app-interior anchors (those anchors are flagged `exemplar-thin`)
  - Visual-family anchors: S2 leaves stay `uncalibrated` until a deliberate scoring-curves@2
  - Stretch S1–S3 if they slip: Cogulator engine B, visual clutter, app graph view
  - HTML sidecars for these plan docs: not generated (write scope limited to the two .md files)

RATIONALE: The tree applies curves at read time and is built for families arriving late, so none
of these items forces rework of a finished step. The north star asks to roll metrics up
transparently and combine them only after learning which matter, so the heuristic, Guide and Diff
all wait on this epic's data.
```

---

## 5. Risk by Slice

```
RISK PER STEP:
  1a: High: one v2 bump must carry the full §3b #1 list (no v3 allowed); screenshot timing vs
      boxes after moving the settle sleep; async addState in the crawl core.
  1b: Medium: robots enforcement at the interceptor must catch JS navigations without blocking
      sub-resources; flayr's own robots.txt may force a recorded opt-out.
  1c: Medium: crawl time ×3 viewports on flayr; breakpoint detection on cross-origin sheets.
  1d: Medium: tracing `src/read` (.ts specifiers) into the Next standalone build (workspace
      fallback defined); Host check on GET diverges from portunus on purpose.
  2a: High: the frontier replaces BFS in the core loop; depth re-keying and resume equivalence;
      checkpoint JSON (whole graph) rewritten after every state on endless crawls.
  2b: Medium: overlay re-read races with CLI writes (atomic rename + hash mitigates).
  2c: High: goal-directed search misses flows whose labels don't match goals (fallback + not-found);
      the live feature approximation drifts from the post-crawl inventory.
  3a: Medium: read-time scoring cost on large tables; collector facts must be right for Groupings.
  3b: Medium: partial crawls distort structure; coverage flags must be right or rankings mislead.
  4a: Medium: Dijkstra approximation vs exact re-time disagree; borrowed KLM/Fitts constants (relative).
  4b: Medium: suggestion flood; cross-viewport dedupe correctness; free-text UI write path.
  5a: Medium: audit seconds per state ×3 viewports; the two engines disagree (shown apart).
  5b: Low: style sampling volume; css-analyzer on cross-origin sheets.
  6a: High: wall clock of ≥ 30 sites at 3 viewports, one at a time at 3000 ms; third-party sites
      block or vary; portunus masking; flayr coverage may plateau below 80 % (chunk cap applies).
  6b: Medium: exemplar-thin app-interior anchors; inverted anchors; scores looking objective
      (mitigated by provenance and "basic average" labels).
  6c: Low: too few raters (n shown); re-signed states (route + title fallback, orphans listed).
  7:  High: credential handling; joined sign-up flow across a role seam; signed-in crawl completeness.
  S1: Medium: Cogulator may not run headless under tsx (timeboxed spike).
  S2: Medium: AIM 3.7-era code on Python 3.14; sample-image fidelity.
  S3: Low/Medium: render performance at ~500 nodes / 1.1k edges.
```

**Planner questions from the previous round: resolved, see design §3b.**
1. v2 field list: resolved, see design §3b #1.
2. What `scoring-curves@1` is: resolved, see §3b #2.
3. Families added after the freeze: resolved, see §3b #3.
4. Key flows: resolved, see §3b #4.
5. The `simple` anchor statistic: resolved, see §3b #5.
6. Fixture app in the calibration set: resolved, see §3b #6.
7. robots.txt scope and politeness values: resolved, see §3b #7.
8. Accepted flows and the tracked config: resolved, see §3b #8.
9. Features during the crawl: resolved, see §3b #9.
10. Stale numbering: escalation wording resolved by §3b #11; CONTEXT.md is already current.

Ratings storage is resolved by §3b #10.

**Review decisions recorded in this plan (no longer open):**
- robots enforced in the interceptor for navigation requests; robots and excluded links recorded as blocked edges (`risk: 'robots'`, `'excluded'`).
- Per-mode budget and depth semantics (horizontal plan L3 table).
- Raw-only scores with read-time scoring; member vs set files; app-level leaves in the member `app` block.
- `suggestions.json` has a single writer (the crawler); status lives in the overlay; dedupe across viewports by id.
- Only crawls take the lock, and a run queue serializes long runs.
- Read lib reaches the UI through `next.config` tracing (workspace fallback).
- Calibration crawls exit on a coverage threshold or chunk count.

**Remaining risk:** the `.ts`-specifier tracing in the Next standalone build is unproven until `ui-read-lib-bridge` runs. The fallback (`packages/read` workspace) is defined and would be recorded in D8.

---

## 6. Moldability Notes

- **Can move earlier:**
  - `exemplar-set-curation` drafting (any time; only validation waits for the batch runner).
  - `calibration-derive` (builds and tests on synthetic sets while 6a's batch runs).
  - Step 6c ratings (any time after 4a and 2c).
  - `ui-ratings-list` (any time after `ratings-store-cli`).
- **Can reorder:**
  - 2b, 2c and 3a are mutually independent after 2a/1d.
  - 5a, 5b and 4b are independent of each other.
  - S1–S3 can interleave anywhere after their dependencies.
- **Can drop if scope shrinks:**
  - S1, S2a/b and S3 (stretch, no core dependents).
  - `breakpoints-auto` (explicit viewports always work).
  - `ui-viewport-compare`.
  - The Pantheon-UI calibration configs, if G2 rejects portunus (exemplars + flayr still form a broad set).
- **Can split further:**
  - `robots-txt-respect` (parser vs interceptor enforcement).
  - `priority-frontier` (frontier vs checkpoint v2).
  - `exemplar-crawl-batch` (runner vs enforced profile).
  - `calibration-derive` (statistics vs provenance and guard), if any runs past 2 days.
- **Might need new steps:**
  - A crawl-performance step (incremental checkpoints, frontier-only writes), if the 2a checkpoint cost shows on flayr full chunks.
  - A `packages/read` workspace step, if the 1d tracing fails.
  - A signed-in exemplar step, if `exemplar-thin` anchors prove too weak.
  - A `scoring-curves@2` step, if S2 lands.
- **Learning loop:**
  - 1c's flayr timings size 2a's chunk budgets and 6a's batch.
  - 2a's full-mode coverage tells 3b how much the coverage flags matter, and sets whether the 6a exit threshold is 80 % or the chunk cap.
  - 6a's exemplar distributions may change which leaves the founder trusts first.
