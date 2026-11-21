# Horizontal Plan: ui-complexity-scoring

> **Post-gate notes (2026-11-20). These win over the body below.**
> - **Epic split.** Steps 1a–4b plus S1 and S3 are Epic 1 (`ui-complexity-scoring`). Steps 5a–7, G2, G3 and S2 are Epic 2 (`ariadne-calibration`).
> - **Calibration is continuous.** It runs as derive → re-grade diff → accept, with a `current` pointer. Wherever this doc says "freeze" (`curves freeze`, `curves-freeze-v1`, "frozen scoring-curves@1"), read "accept the current version". Epic 2's own /plan replans step 6b.
> - **`simple` anchor** = the exemplar median (design §3b #5).
> - **Calibration exit rule:** 5 completed flayr chunks (founder), not 80% / 10.
> - **Gate G1** clears before step 1d.


**Epic:** ui-complexity-scoring · **Branch:** `feat/ui-complexity-scoring` (from `main`)
**Inputs:** design-discussion.md (rev 4; §3a slice map; **§3b planner resolutions win over §3, §3a and §4**; §6 Q5/Q6 founder answers), research-brief.md, grill-record.md (round 1), the H/V collaborative review (researcher, architect, UI designer), `.pHive/CONTEXT.md`, `.pHive/project-profile.yaml`, `.pHive/cycle-state/ui-complexity-scoring.yaml`, code under `src/`, `test/`, `docs/`, and `/pantheon/code/portunus/ui` as the UI reference.

This is the breadth map: what each layer needs overall to take Ariadne from "Map" to "Map + Measure + Chart, with a UI". It sets no order; the vertical plan does that. Paths marked *(new)* are proposed locations; every other path exists today.

---

## 1. Layer Inventory

| # | Layer | Today | How this epic affects it |
|---|---|---|---|
| L1 | **Crawler / collector** | `src/crawler.ts` (704 lines: `candidateActions()` :90, request interceptor `context.route('**/*')` :239, `settle()` :363, `addState()` :452, `loop()` :556, `explore()` :583), `src/browser/collect.js`, `src/safety.ts`, `src/signature.ts` | Screenshots at state capture, moved politeness sleep, masks; new collector facts (required, landmarks, group and nav membership, step markers, styles, contrast samples); in-page audits; live suggester hook; **robots.txt for every target**, enforced in the interceptor; excluded and robots-disallowed links recorded as blocked edges. Crawl-safety applies throughout. |
| L2 | **Snapshot schema / store** | `src/model.ts` (`SCHEMA_VERSION = 1`, `RiskKind`), `src/store.ts` (`SQL_SCHEMA`, atomic writes, strict version check), `docs/graph-schema.md` | One bump to v2 that carries every field the epic needs (§3b #1), nullable until filled; no v3 in this epic. Sibling artifacts: screenshots, `features.json`, `walkthroughs.json`, `suggestions.json`, raw-only `scores.json` / `scores.sqlite` per member plus a set-level file. |
| L3 | **Crawl orchestration** | FIFO `queue: string[]` (:146) and `Checkpoint` (:19-23); hard budgets (`maxStates` 200, `maxDepth` 6, `timeLimitSec` 1800) counted across resumes (`elapsedBefore` :149, `timeUp()` :190); one `--viewport` per crawl; `DEFAULT_VIEWPORTS` at `src/config.ts:97-100` | Viewport presets / `WxH[,touch]` / `auto`; crawl sets; `bounded` (today) / `full` / `flows` / `--flows-first` modes with defined per-mode budget and depth semantics; a deterministic priority frontier in the checkpoint; overlay re-read at checkpoints; a file-based **run queue**; a sequential **exemplar batch**. |
| L4 | **Measure** | Only the proto-measure `src/summary.ts` | All new `src/measure/`: curves, metric tree (applied **at read time**), eight families, coverage, flows, StateMatcher, PathCostEngine, suggester, feature inventory, calibration. |
| L5 | **Ratings** | None | SEQ ratings store at `ARIADNE_HOME/ratings/<target>.jsonl` (§3b #10), free-text rater name, route + title fallback key, orphan detection, `ratings export` to `data/ratings/`. |
| L6 | **CLI** | `src/cli.ts` (`crawl`, `summarize`), `bin/ariadne.js` | New: `breakpoints`, `measure`, `queue`, `priorities`, `flows list/accept/reject/export`, `exemplars list/crawl`, `curves derive/freeze`, `rate`, `ratings export`, `ui`. The CLI is the only write path (D8). **Only crawls take the lock.** |
| L7 | **Read library** | None (`readGraphJson` in `src/store.ts` only) | New read-only `src/read/`: crawl sets, snapshots, read-time scoring (raw + selected curves), features, walkthroughs, suggestions merged with overlay status and deduped across viewports, ratings (with orphans), queue and progress, screenshot paths with runs-root confinement. Imported by the UI via `next.config` (no package split). |
| L8 | **UI app** | None | New `ui/`: Next.js 16 standalone after `portunus/ui`; about 16 views and panels; actions (measure, enqueue crawl, derive curves, priorities, accept/reject, rate); stale-score and unfinished-crawl badges; axe-clean in e2e; colourblind-safe score encoding. |
| L9 | **Python visual step** *(stretch)* | None | New `measure-visual/` `uv` project: AIM ports + `visual-clutter` A/B over screenshots. |
| L10 | **Test fixtures + host-rule environment** | `test/fixtures/server.ts` (3 pages), `test/helpers.ts`, node:test suites, `src/lock.ts:8` defaulting to `~/.ariadne/crawl.lock` | Fixture app grows to cover every leaf, flow, audit, suggester rule and robots case; a second small exemplar fixture site; `scripts/env.sh`; lock resolution `ARIADNE_LOCK → ARIADNE_HOME → ~`; sandbox-HOME guard test; UI e2e with a stub CLI and axe. |
| L11 | **Docs / decisions** | `docs/decisions.md` (D0–D6), `docs/graph-schema.md` (v1), `README.md`, `docs/runs/` | D4 amended (lock resolution, lock policy, run queue); D7 metric tree + curves + read-time scoring; D8 UI data access; D9 viewports + crawl sets; D10 frontier, modes, depth and budget semantics (amends D1 BFS); D11 robots.txt + third-party crawling (extends D3/D4). Schema v2, measure, flows and calibration docs; run summaries. |
| L12 | **Target configs, overlay + secrets** | `configs/flayr-signed-out.json` (git-tracked); `role.storageState` path support in `loadConfig` | Committed: `configs/<target>.measure.json`, `configs/<target>.priorities.json`, `configs/flayr-dev-signed-in.json`, `configs/exemplars/*.json` (≥ 30 sites), Pantheon-UI calibration configs, `curves/scoring-curves@N.json`, `data/ratings/`. Uncommitted: `ARIADNE_HOME/targets/<target>/overlay.json` (accepted flows, priorities, suggestion status, §3b #8), `ARIADNE_HOME/secrets/` storageState, `ARIADNE_HOME/queue/`. |

---

## 2. Per-Layer Requirements

### Layer L1: Crawler / collector

CAPTURE HOOK AND TIMING (`src/crawler.ts`):
- Screenshot in `addState()` (:452), called from `initRoot()` (:285) and `explore()` (:682). `addState` is synchronous today, so it must become async, or capture moves to its two call sites.
- Move the trailing `sleep(actionDelayMs)` in `settle()` (:377) to before each action, so the shot follows the final collect (grill H2).
- Full-page WebP quality 100 (lossless); PNG when the page is taller than 16,383 px; `animations: 'disabled'`, `scale: 'css'`.
- Masks: `signature.ignoreSelectors` regions, configured mask selectors, every `input[type=password]`.
- Screenshot, audit and style-sampling time count against the budget: `stats.{screenshotSec, auditSec, styleSec}` (grill U3).

COLLECTOR FACTS (`src/browser/collect.js`, raw only, nothing derived):
- Structure facts: `Control.required` (`required`, `aria-required`); landmark regions with boxes; control → list/table/grid group membership; nav-landmark membership on each control; step markers (`aria-current="step"`, "Step n of m" text).
- Style facts: sampled computed styles (font sizes, families, text colours, spacing values); contrast samples (foreground/background pairs with boxes).

IN-PAGE AUDITS (at state capture, read-only, allowed on third-party pages, §3b #7):
- `@axe-core/playwright` and IBM `accessibility-checker`, kept apart (A/B): violations by impact and rule, with element boxes.
- Contrast via `colorjs.io`: WCAG 2 and APCA failures from the contrast samples.
- Toggleable per run (`--audits` / config).

LIVE HOOKS:
- Suggester rules run on each new state. L4 owns the rules; the crawler is the **single writer** of `suggestions.json`.
- Flow-goal matching on each new state for `--mode flows` (StateMatcher from L4); results go to `walkthroughs.json`.
- Live feature-id approximation (route prefix) for the flows-mode fallback (§3b #9).

ROBOTS.TXT (new; for **every** target, §3b #7):
- `src/crawl/robots.ts` *(new)*: fetch `robots.txt` once per origin at crawl start (GET, cached in the run dir); match the user-agent token from `userAgentSuffix` and `*` groups; `Allow`/`Disallow` longest match (RFC 9309); `Crawl-delay` raises `actionDelayMs`, never lowers it. A 4xx means allow all; a 5xx or network failure means disallow all (fail closed).
- **Enforcement point:** the `context.route('**/*')` interceptor (:239) aborts any navigation request (`req.isNavigationRequest()`) to a disallowed URL, so the start URL, `reach()` via `entryUrl`, `navigate` actions, link clicks and JS-driven navigations are all covered at one choke point. Aborts are counted in `stats` and `Snapshot.robots`.
- **Recording:** `candidateActions()` (:90) pre-checks hrefs. A disallowed href becomes a blocked edge (`activated: false`, `to: null`, `risk: 'robots'`, `targetUrl`) instead of a candidate. A JS navigation the interceptor aborts is recorded the same way after the fact.
- `safety.respectRobots` defaults to `true` for every config. An own-target config (flayr, Pantheon UIs) may set `false` explicitly, with a required `robotsOptOutReason`. It is forced `true` for any config tagged `exemplar`.

EXCLUDED ROUTES (decision):
- Today `candidateActions()` drops excluded hrefs with no edge (`exclude.some(...)` → `return`, :110). That makes a link to an excluded route vanish, and a state whose only exits are excluded looks like a dead end.
- **Decision:** excluded hrefs are also recorded as blocked edges with `risk: 'excluded'`. They are traversal-blocked like any risky edge, so Levels and Connectivity are unchanged, but coverage and dead-end leaves can tell "nothing here" from "we chose not to go".

SAFETY (crawl-safety concern):
- Risky controls stay `activated: false`; non-GET/HEAD/OPTIONS are still aborted; typing never presses Enter.
- Audits, style sampling and robots handling add no mutating requests and press nothing (fixture request log).
- Signed-in runs use dev test accounts only. Third-party runs are signed-out only.

---

### Layer L2: Snapshot schema / store

SCHEMA v2 (`src/model.ts`, `SQL_SCHEMA` in `src/store.ts`, `docs/graph-schema.md`; one bump, the full §3b #1 list, nullable until filled):
- State: `screenshot { path, kind, width, height, scrollX, scrollY, format }`, `landmarks[]`, `stepMarkers`, `styles` (sampled computed styles), `contrastSamples`, `audits` (`{ engines: { axe, ibm }, contrast }`).
- Control: `required`, `groupId` (list/table/grid membership), `navLandmark` (nav membership).
- Snapshot: `viewport.class` (`desktop | tablet | mobile | custom`), `crawlSet`, `theme`, `mode`, `configHash`, `measureConfigHash`, `exemplar` (`good` | null), `robots` (`{ fetched, status, optOut, disallowedHits }`).
- Stats: `screenshotSec`, `auditSec`, `styleSec`.
- `RiskKind` gains `'robots'` and `'excluded'` (blocked-edge kinds; see L1).
- `State.depth` semantics change to "min hops found so far" (see L3); documented in graph-schema and D10.
- Fold metrics are not stored; they are derived from boxes and viewport height.

READERS / WRITERS:
- `readGraphJson` keeps rejecting other versions (v1 rejected; nothing is on disk).
- JSON and SQLite round-trip tests cover every new field, including nulls.
- `writeFileAtomic` (temp + rename) for every JSON artifact; SQLite built fresh and renamed (D2).

SIBLING ARTIFACTS:
- Per member run (`runs/<id>/`): `screens/<stateId>.webp|png`; `features.json` (`{ id, name, states[], flows[], coverage }`); `walkthroughs.json` (flows-mode results: reached / not-found per declared flow, path, states explored); `suggestions.json` (crawler is the single writer; `{ id, name, from, to, evidence, featureId, score }`; `id` = hash of normalized `to` matcher + featureId, so the same suggestion has the same id in every viewport).
- Per member `scores.json` + `scores.sqlite` (**raw values only**): per-state leaves (fold, page), per-flow leaves, and an `app` block holding app-level leaves for that viewport's graph (compactness, stratum, share at levels ≥ k, token drift, completeness by feature). It records the graph hash, `measureConfigHash` and measure version. It has no curves version and no leaf scores, so freezing curves never makes it stale.
- Per set (`runs/sets/<setId>/`): `set.json` manifest (members, viewport classes, status) and `scores-set.json` (member score hashes, cross-viewport same-route index, set-level feature completeness).
- `graph.sqlite` stays crawl-owned and is rewritten on every finish (grill H3); scores never go into it.

CHECKPOINT (`checkpoint.json`):
- `{ graph, queue, sigParts }` becomes `{ graph, frontier, sigParts, mode, configHash, overlayHash, chunk }`: the serialized priority queue with a discovery counter for tie-breaks, the chunk counter, and per-chunk budget usage.

---

### Layer L3: Crawl orchestration

VIEWPORTS (`src/config.ts`, `src/cli.ts`):
- Presets: desktop 1440x900, tablet 768x1024 touch, mobile 390x844 touch, `phone` as an alias for mobile; they replace `DEFAULT_VIEWPORTS` (:97-100).
- `--viewports` takes a list, presets, `WxH[,touch]` or `auto`. `auto` uses `src/crawl/breakpoints.ts` *(new)*: `CSSMediaRule.media` from same-origin sheets, with `matchMedia` probes as the fallback.

CRAWL SETS (`src/crawl/crawl-set.ts` *(new)*):
- One lock, one group id; viewports run in sequence; each is its own snapshot; `crawlSet` is stamped into each member; manifest at `runs/sets/<setId>/set.json`.

MODES, BUDGETS AND DEPTH (D10):

| Mode | Budgets | `maxDepth` | Stops when |
|---|---|---|---|
| `bounded` (default; today's behaviour) | `maxStates`, `timeLimitSec` as overall hard caps, counted across resumes as today | hard prune | budget exhausted or frontier empty |
| `full` | DEFAULTS `maxStates` 200 / `maxDepth` 6 / `timeLimitSec` 1800 are **ignored**. Per-chunk budgets `chunk.timeSec` (= `--session-limit`, required) and optional `chunk.maxNewStates`. Optional overall caps `total.maxStates` / `total.timeSec`, unset by default (unlimited). | soft: a priority penalty, not a prune | frontier empty, or an optional overall cap is reached |
| `flows` | overall caps as in `bounded` (sized per run) | soft penalty | every declared flow reached, or budget exhausted |
| `full --flows-first` | `flows` phase, then `full` semantics | soft penalty | as `full` |

- `perRouteCap`, `maxActionsPerState`, `excludeRoutes`, robots and every D3/D4 rule apply in every mode.
- **Depth under best-first:** `State.depth` = min hops from the start found so far over traversable edges. It is updated when a shorter path appears; queued entries are re-keyed and explored states are not re-explored. **Levels** (L4) is still recomputed post-crawl from the whole graph and is the scoring measure.
- `reach()`'s replay guard (`depthGuard > maxDepth + 2`, :493) becomes its own replay-chain limit, independent of `maxDepth`.

PRIORITY FRONTIER (`src/crawl/frontier.ts` *(new)*):
- Priority = user priorities (route/feature patterns × weight from `configs/<target>.priorities.json`, the overlay, or `--priority`) + flow-goal heuristic (matcher term overlap, route-prefix progress) − depth penalty + novelty bonus (unseen route template).
- Ties are broken by discovery order: the same inputs give the same crawl, with no LLM (D1). `bounded` with no priorities reproduces today's BFS order.
- Persisted in the checkpoint; the run stops cleanly at every chunk boundary.

OVERLAY RE-READ:
- At each checkpoint, the crawler re-reads `ARIADNE_HOME/targets/<target>/overlay.json` (priorities, accepted flows). If `overlayHash` changed, it re-scores the frontier. Chunked runs pick up changes at the next chunk at the latest.

RUN QUEUE AND LOCK POLICY (`src/crawl/queue.ts` *(new)*, D4 amended):
- **Only crawls take the machine-wide lock.** `measure`, `rate`, `flows accept/reject/export`, `priorities`, `curves`, `ratings export` and the UI never take it. They write their own files atomically.
- `ariadne queue add|list|rm|run`: a file-based FIFO under `ARIADNE_HOME/queue/`. Jobs are a crawl-set chunk, an exemplar batch, or a signed-in chunk. One worker (`queue run`, started by hand or by a scheduled task on dragon) takes the lock per job, respects load limits, and writes a status file per job for the progress view.

EXEMPLAR BATCH (`src/crawl/exemplars.ts` *(new)*):
- Validates `configs/exemplars/*.json` (each tagged `exemplar: good`), then crawls one site at a time as a crawl set at the calibration viewports; enqueued as one queue job.
- Third-party profile enforced in code: signed-out only (a `storageState` is rejected), robots forced on, small budgets (a few pages), politeness floor of 3000 ms (raised by `Crawl-delay`), nothing pressed; per-file overrides of these are ignored.
- Batch manifest: done / failed / robots-skipped per site; a failing site never stops the batch; resumable.

---

### Layer L4: Measure

CURVES (`src/measure/curves.ts` *(new)*):
- Port Lighthouse `getLogNormalScore` with its Apache-2.0 header, inverted (higher = more complex); `simple` → 0.1, `typical` → 0.5; clamped linear map for bounded ratios.
- Anchors keyed by leaf × viewport class × scope in `curves/scoring-curves@N.json`, with `sources`, `n`, `statistic`, `exemplar-thin`; versions immutable. Parity test against Lighthouse's own examples.

METRIC TREE, APPLIED AT READ TIME (`src/measure/tree.ts` *(new)*, a pure function used by `src/read`):
- Inputs: raw leaves from `scores.json` + the selected curves version (default: the latest frozen; none → `uncalibrated`).
- Family = unweighted mean of applicable leaf scores; a non-applicable leaf has weight 0; a failing leaf makes the family `null`. Complexity = unweighted mean of families per state, flow and app. Labelled `basic-average`.
- Before 6b (no frozen curves) every leaf is raw-only and `uncalibrated`. Ranking by raw leaf works; family and complexity show "not yet calibrated" (§3b #2). Leaves added after a freeze stay `uncalibrated` until a new version (§3b #3).

LEAF FAMILIES (`src/measure/leaves/*.ts` *(new)*, fold and page scope for every per-state leaf):
- **Items:** interactive controls; by group (actions, inputs, links, navigation); inputs; required inputs; risky actions; hidden controls; headings; text length; text density; open dialogs; choice cost (Cockburn 2007).
- **Groupings:** landmark regions; geometric control clusters; headings-to-sections ratio; list/table groups; max controls in one group.
- **Levels:** fewest traversable steps from the start (graphology `MultiDirectedGraph`); discovery depth (informational, grill V1).
- **Connectivity:** out/in-degree (traversable); dead end (only on complete states, excluding `excluded`/`robots` exits); betweenness; app-level compactness, stratum, share at levels ≥ k.
- **Path cost** (per flow): steps, clicks, typing, selects, scrolls, screens, branches, predicted seconds.
- **Accessibility:** violations by impact per engine; contrast failures (WCAG 2, APCA); tap targets below 24 / 44 px on touch viewports.
- **Design consistency:** distinct font sizes, families, text colours and spacing per state and per app; `@projectwallace/css-analyzer` token drift app-wide.
- **Visual** *(stretch, via L9)*: AIM m4/m7/m8/m21/m22 + colourfulness; visual-clutter FC/SE.

COVERAGE (`src/measure/coverage.ts` *(new)*):
- `complete | partial | unexplored` per structural leaf; app-level ratios; "complete by feature". The calibration exit criterion uses these.

FLOWS (`src/measure/flows.ts`, `src/measure/matcher.ts` *(new)*):
- StateMatcher `{route, title, heading, dialog, control:{role,name}}` for `from` / `to` / `via`, evaluated on a live `RawPage` and a stored `State`; cheapest of several matches; the last step may be a blocked control.
- Automatic flows to every state; Dijkstra on approximate cost, then exact re-time; fewest hops also reported.
- **Joined flows:** a flow may be declared as segments across roles with a declared seam (§3b #4: signed-out sign-up + signed-in first post). Path cost sums the segments, and the seam is shown, never crawled.

PATH-COST ENGINES (`src/measure/engines/` *(new)*):
- `PathCostEngine.time(path, preset) → {seconds, operators[], engine, version}`. Engine A: KLM / touch-KLM, Fitts from boxes, scroll operator, M by KLM rules, choice time. Engine B *(stretch)*: Cogulator on the same paths.

SUGGESTER (`src/measure/suggest.ts` *(new)*):
- Rules: creation/connection verbs; form with submit; wizard/stepper (step markers); "Create …"/"New …" dialog; high-betweenness entry into an unexplored subtree.
- Rank, cap and dedupe within a run. Across a set's viewports, suggestions dedupe at read time by id (`to` matcher + feature). Status (accepted/rejected/priority) is never written to `suggestions.json`; it lives in the overlay, keyed by suggestion id.

FEATURE INVENTORY (`src/measure/features.ts` *(new)*):
- Top-level nav entries (from nav membership), route-prefix subtrees, and dialogs/wizards reached from them; stable id = route prefix + nav label. A live approximation during crawls; the final `features.json` is derived after the crawl (§3b #9).

OUTPUTS:
- `ariadne measure <run-dir | crawl-set>` writes the member `scores.json`/`scores.sqlite` (raw) and the set-level `scores-set.json`; it refuses a stale graph.

CALIBRATION (`src/measure/calibrate.ts` *(new)*):
- `ariadne curves derive --from <crawl-sets…> --name scoring-curves@1`: `simple` = **median of the exemplar distribution**, `typical` = **median of the broad set** (flayr + Pantheon UIs + exemplars) (§3b #5). Sources, n and statistic are recorded per anchor; anchors with few exemplars are flagged `exemplar-thin`. Derivation refuses inverted anchors (`simple` ≥ `typical`) and reports them. The **fixture app is never in the set** (§3b #6).
- `curves freeze <name>` after the founder's review; recalibration is only ever a new version.

---

### Layer L5: Ratings

STORE (`src/ratings/` *(new)*):
- `ARIADNE_HOME/ratings/<target>.jsonl`, append-only (§3b #10): `{subject: flow|feature|state, subjectId, route, title, viewport, rater, seq (1–7), comment, at, snapshotId}`.
- `subjectId` (flow name, feature id, state signature) is **stable while the screen is unchanged**. `route` + `title` are stored as a fallback key, so a rating whose signature has changed can be re-attached by route + title.
- A rating that matches neither in the selected snapshot is **orphaned**: kept, listed separately, never silently dropped.
- `rater` is a free-text name per rating (§6 Q5): trimmed and length-bounded. The UI remembers it in the browser; the CLI takes `--rater`.
- `ariadne ratings export` writes a committable copy under `data/ratings/<target>.jsonl` (rater names only, no other personal data).

AGGREGATION:
- Mean SEQ and n per subject × viewport, joined to computed complexity; n always shown (meaningful from about 5 raters).

---

### Layer L6: CLI

SUBCOMMANDS (`src/cli.ts`, split into `src/cli/*.ts` *(new)* as it grows; every subcommand has `--json`):
- `crawl` (lock): `--viewports`, `--mode bounded|full|flows`, `--flows-first`, `--priority <pattern=weight>`, `--audits on|off`, `--session-limit`, `--total-states`, `--total-time`, plus the existing flags.
- `queue add|list|rm|run` (only `run` takes the lock, per job).
- `breakpoints <url>`; `measure <run-dir | crawl-set> [--visual]`.
- `priorities list|set|rm --target <t>` → overlay.
- `flows list|accept|reject <id> [--priority n]` → overlay; `flows export --target <t>` → `configs/<target>.measure.json` (the only path to the tracked file, run by a person).
- `exemplars list|crawl` (crawl enqueues the batch).
- `curves derive|freeze`; `rate …`; `ratings export`; `ui`; `summarize` (reads v2).

CONTRACT:
- The UI spawns the CLI with an argument array (no shell). Free text (rater, comment, flow names) is passed as single validated, length-bounded arguments. Exit codes and `--json` output are stable.
- Lock policy as in L3: only `crawl` and `queue run` take the lock.

---

### Layer L7: Read library

`src/read/` *(new)*, read-only, no lock:
- `listCrawlSets()` with status (complete / unfinished / running), `listSnapshots()`, `loadGraph(id)`.
- `loadScores(id, { curves })`: raw leaves + the tree applied at read time with the selected or latest frozen curves; reports staleness against the graph hash and measure config hash.
- `loadSetScores(setId)`, `loadFeatures(id)`, `loadWalkthroughs(id)`.
- `loadSuggestions(setId)`: merges members' `suggestions.json`, dedupes by id across viewports, and joins status from the overlay; rejected suggestions included with their status.
- `loadOverlay(target)`, `loadQueue()`, `loadProgress(runDir)` (running chunk, frontier size, coverage).
- `loadRatings(target, snapshot)`: aggregates, with re-attached and orphaned lists; `loadCurves(name)`; `loadBatchManifest()`.
- `screenshotPath(snapshotId, stateId)` resolves only inside the runs root; `sameRoute()` for the viewport switcher; roots come from `ARIADNE_HOME`, never from request input.

PACKAGING FOR THE UI (decision): `ui/` imports `src/read/` directly through Next.js config, not a workspace package. The config:
- `ui/next.config.mjs` sets `outputFileTracingRoot` to the repo root and allows the external directory (`experimental.externalDir`, `turbopack.root`).
- `ui/tsconfig.json` sets `paths` (`@ariadne/read` → `../src/read/index.ts`) and `allowImportingTsExtensions` (src uses `.ts` specifiers).

The standalone build must contain the traced `src/read` and `src/measure/tree.ts` files. If the bundler rejects the `.ts` specifiers, the fallback is a small `packages/read` workspace, recorded in D8.

---

### Layer L8: UI app

SCAFFOLD (`ui/` *(new)*, after `portunus/ui`):
- Next.js 16 standalone; loopback bind plus a bind test (`portunus/ui/scripts/check-bind.mjs`).
- `proxy.ts` checks Host on **all** methods. portunus passes GET/HEAD through; Ariadne serves screenshots over GET (grill H6).
- Writes need a same-origin request with a JSON content type; `lib/host-guard.ts`.
- API routes import `src/read` for reads and spawn `ariadne` for writes (D8).
- `ariadne ui` launcher; Playwright e2e on a production build with a stub `ariadne` on PATH (`portunus/ui/e2e/`, `ui/playwright.config.ts`).
- **Every e2e page runs an axe scan and must have no violations.**

VIEWS AND PANELS (all designed in one `/design` pass, G1):
1. Crawl sets / snapshots list, with **unfinished-crawl** and **stale-scores** badges.
2. State detail: screenshot, box overlay, fold line, viewport switcher; then the metric-tree panel, then a11y/contrast overlays.
3. States table: sort by any leaf (raw), family or complexity (after calibration); viewport/scope toggles; group-by-route; coverage badges; viewports side by side.
4. App overview: per-app complexity, compactness/stratum, share at levels ≥ k, completeness by feature, then token drift.
5. Crawl progress: running chunk, frontier size, coverage, queue; "start / resume crawl set" (enqueue).
6. Priorities editor (overlay via CLI).
7. Features table, with flows-mode results (reached / not found) per feature.
8. Flows table and Flow detail: step thumbnails, operator breakdown, blocked last control, joined-flow seam, across viewports; engine A/B *(stretch)*.
9. Suggestions panel: Accept / Reject / Priority, plus a rejected-suggestions list.
10. Calibration-set inspector: batch manifest (done / failed / robots-skipped), exemplar list with filters.
11. Calibration review: exemplar vs broad distributions, sources, n, `exemplar-thin`; derive and freeze actions.
12. SEQ rating prompt (per flow / feature / state; free-text rater name remembered in the browser).
13. People's-ease columns.
14. Ratings and comments list, including orphaned ratings.
15. Visual A/B *(stretch)*.
16. App graph *(stretch)*: Cytoscape + elkjs in a worker.

ACTIONS (all through the CLI): Measure / re-measure; enqueue crawl set; set priorities; accept/reject suggestions; derive and freeze curves; rate. A long-running spawn returns a job id, and its status is polled.

ENCODING: scores use a colourblind-safe sequential scale with a legend from the first score view (3a); "basic average" and "uncalibrated" labels wherever a score shows; default theme only.

---

### Layer L9: Python visual step (stretch)

`measure-visual/` *(new)*, `uv` only, pinned, venv and cache under `/pantheon` via `scripts/env.sh`:
- Ported AIM m4, m7, m8, m21, m22 and colourfulness (Python 3.14); `visual-clutter` as engine B for m7/m8.
- Fold and page crops; JSON per state; pytest via `uv run`; fidelity on AIM sample images.
- `ariadne measure --visual` merges the raw Visual leaves into `scores.json`; they stay `uncalibrated` under `@1` (§3b #3).

---

### Layer L10: Test fixtures + host-rule environment

HOST RULE:
- `src/lock.ts:8`: `ARIADNE_LOCK → ARIADNE_HOME/crawl.lock → ~/.ariadne/crawl.lock` (D4 amended; grill C1).
- `scripts/env.sh` *(new)*: `TMPDIR`, `ARIADNE_HOME`, `PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `UV_CACHE_DIR`, sandbox `HOME`, all under `/pantheon`.
- Guard test: the sandbox `HOME` stays empty after a full test run (grill C4).

FIXTURE APP (`test/fixtures/server.ts`, split into `test/fixtures/pages/` *(new)*):
- Required-field form; 3-step wizard ("Step n of m", `aria-current="step"`) ending on a risky Publish; dead end; hub; tall page (> 16,383 px).
- Low-contrast block; small tap targets; CSS breakpoint at 900 px; landmarks; lists/tables; a nav with feature subtrees; a "Create …" dialog.
- Planted axe/IBM violations; an inconsistent-styles page and its consistent twin.
- `robots.txt` with a Disallow route, a JS navigation into it, and a 5xx variant; an excluded route linked from a page with no other exits.
- A second small exemplar fixture site for the batch runner.

TEST SUITES: node:test via tsx (crawler, schema, curves, tree, every leaf with hand-computed answers, flows, engines, suggester, features, ratings, calibration, queue); Playwright Test + axe for `ui/`; pytest for `measure-visual/`.

---

### Layer L11: Docs / decisions

- `docs/decisions.md`:
  - D4 amended: lock resolution, only crawls lock, run queue.
  - D7: metric tree, curves, read-time scoring.
  - D8: UI data access and read-lib packaging.
  - D9: viewports and crawl sets.
  - D10: frontier, modes, per-mode budgets, depth semantics; amends D1 BFS.
  - D11: robots.txt for every target, third-party profile, excluded/robots blocked edges; extends D3/D4.
- `docs/graph-schema.md` v2 plus sibling artifacts, checkpoint and overlay formats.
- `docs/measure.md` (leaf catalogue, tree, coverage, scores files); `docs/flows.md` (StateMatcher, joined flows, engines, suggester); `docs/calibration.md` (set composition, ≥ 30 exemplars, anchor rule, `exemplar-thin`); `curves/CHANGELOG.md`.
- `README.md` usage for every subcommand; `docs/runs/` summaries for every flayr, Pantheon and exemplar batch run. (`.pHive/CONTEXT.md` is already current.)

---

### Layer L12: Target configs, overlay + secrets

- Committed configs:
  - `configs/<target>.measure.json`: flows (StateMatchers, joined segments), presets. Changed only by people or by `flows export`.
  - `configs/<target>.priorities.json`: baseline priorities.
  - `configs/flayr-dev-signed-in.json`.
  - `configs/flayr.measure.json`: the four key flows.
  - Pantheon-UI calibration configs: portunus against its dev vault with masks on secret values, mnemosyne, heimdall. Own targets, robots on unless opted out with a reason.
  - `configs/exemplars/*.json`: at least 30 sites tagged `exemplar: good`, each with a category (marketing, docs, app-interior) and a rationale.
- Overlay (`ARIADNE_HOME/targets/<target>/overlay.json`, §3b #8): accepted flows, priorities, suggestion statuses keyed by suggestion id. Atomic writes; hashed into the checkpoint. The UI never writes tracked files.
- Secrets: the storageState from the founder's secure prompt, under `ARIADNE_HOME/secrets/`. It is never committed, never logged, and never in an error.
- Third-party screenshots stay local under the runs root and are never committed (§3b #7).

---

## 3. Cross-Layer Dependencies

### Contracts (pinned shapes many layers share)

| Contract | Producer | Consumers | Must pin |
|---|---|---|---|
| **Schema v2** | L2 (types), L1 (writes) | L3, L4, L7, L8, L9, L11 | The full §3b #1 list, nullable; `RiskKind` + `robots`, `excluded`; depth semantics; v1 rejected |
| **Crawl set** (`set.json`, `Snapshot.crawlSet`) | L3 | L4, L7, L8 | Group id, members, viewport classes, status |
| **Checkpoint v2** | L3 | L3 (resume), L7 (progress) | Frontier serialization, tie-break counter, chunk counter, config/overlay hashes |
| **Mode / budget semantics** | L3 | L1, L6, L8 (progress) | Per-mode table (L3); per-chunk vs overall caps; soft vs hard `maxDepth` |
| **StateMatcher** | L4 | L3, L4, L12, L8 | Fields, precedence, live vs stored evaluation, joined-flow segments |
| **Overlay** (`ARIADNE_HOME/targets/<t>/overlay.json`) | L6 (`priorities`, `flows accept/reject`) | L3 (re-read at checkpoint), L7, L8 | Priorities, accepted flows, suggestion status by id; atomic writes; hash |
| **`configs/<target>.measure.json`** | People / `flows export` | L3, L4 | Flows, presets; never written by the UI |
| **`scoring-curves@N`** | L4 (`curves derive`) | L7 (read-time scoring), L8 | Key leaf × class × scope; simple = exemplar median, typical = broad median; sources, n, statistic, `exemplar-thin`; immutable |
| **`scores.json` (member) / `scores-set.json` (set)** | L4 | L7, L5 (join), L9 (Visual merge) | Raw only; per-state, per-flow, `app` block; graph hash + measure config hash; no curves; staleness refusal |
| **Read-time scoring** (`tree.ts`) | L4 | L7, L6 (`measure --table`) | Pure function of raw + curves; `uncalibrated` behaviour |
| **PathCostEngine** | L4 | L4, L8 | `time(path, preset) → {seconds, operators[], engine, version}` |
| **`suggestions.json`** | L1 (single writer) using L4 rules | L7 (merge + dedupe + overlay status), L6, L8 | Stable id = hash(`to` matcher + featureId); append-only; no status field |
| **`walkthroughs.json`** | L3 (flows mode) | L7, L8 (Features view) | Per flow: reached / not-found, path, states explored |
| **`features.json`** | L4 | L3 (live approximation shares the id function), L5, L8 | Stable id = route prefix + nav label; coverage |
| **robots policy** | L1 | L1 (interceptor + candidates), L2 (`Snapshot.robots`), L3 (batch skips) | RFC 9309 match, 4xx/5xx semantics, `Crawl-delay`, opt-out reason, blocked-edge `risk: 'robots'` |
| **Run queue** (`ARIADNE_HOME/queue/`) | L6 (`queue add`, `exemplars crawl`, UI enqueue) | L3 (`queue run` worker), L7, L8 | Job kinds, status file, one lock per job |
| **Exemplar config** | L12 | L3, L4, L8 | `exemplar: good`, category, rationale; profile not overridable |
| **Ratings jsonl** | L5 via L6 | L7, L8 | Stable-while-unchanged subject id + route/title fallback; orphans kept; export copy |
| **Read library API + UI packaging** | L7 | L6, L8 | Read-only, runs-root confinement, next.config tracing of `src/read` |
| **CLI write surface** | L6 | L8 | Argument arrays, validation, `--json`, exit codes, job ids for long runs |

### Point dependencies

```
L1 screenshot capture        → L2 State.screenshot, L10 env
L1 structure facts           → L2 landmarks/groupId/navLandmark/stepMarkers
L1 style + contrast facts    → L2 styles/contrastSamples
L1 audits                    → L2 State.audits, L10 planted violations
L1 robots / excluded edges   → L2 RiskKind robots/excluded, L10 fixture robots.txt + excluded route
L1 live suggester            → L4 suggest.ts, L4 feature-id function, L2 suggestions.json
L3 viewports / auto          → L1 per-viewport context, L2 viewport.class
L3 crawl sets / queue        → L2 crawlSet, L10 lock (only crawls lock)
L3 frontier + modes          → L4 StateMatcher, L12 priorities + overlay, L4 feature-id function
L3 overlay re-read           → L6 priorities / flows accept (atomic overlay writes)
L3 exemplar batch            → L12 exemplars, L1 robots, L3 queue
L4 Items                     → L1 required, boxes, visibility, viewport height
L4 Groupings                 → L1 landmarks + groupId
L4 Levels / Connectivity     → L2 traversable edges (excluding robots/excluded), L4 coverage
L4 features                  → L1 navLandmark
L4 suggester                 → L1 stepMarkers, L4 features, L4 betweenness
L4 flows / path cost         → L4 Levels graph, StateMatcher, engines, L1 boxes
L4 Accessibility             → L1 audits + contrast samples + boxes
L4 Design consistency        → L1 styles, css-analyzer
L4 calibration               → L3 sets of flayr + Pantheon UIs + exemplars (coverage threshold), all leaves
L4 Visual (stretch)          → L9 over L2 screenshots
L5 ratings                   → L4 flow names, feature ids; L2 signatures + route/title; L8 rater name
L7 read lib                  → L2 schema, sibling artifacts, L4 tree.ts + curves, L12 overlay, L3 queue
L8 every view                → L7 (reads), L6 (writes); next.config tracing of src/read
L8 progress / priorities     → L3 queue + checkpoint, L6 priorities
L8 features view             → L4 features, L3 walkthroughs.json
L8 app overview              → L4 app block (structure; token drift after consistency)
L8 calibration inspector     → L3 batch manifest, L12 exemplars
L12 signed-in config         → L10 secrets dir; security:plan-audit G3
L11 docs                     → every layer
```

---

## 4. Layer Map Diagram

Use standard fenced ` ```mermaid ``` ` blocks per `hive/references/planning-format-contract.md §3`. `A --> B` means B depends on A.

```mermaid
graph TD
accTitle: Layer Map Diagram
accDescr: The twelve layers this epic touches and their dependencies; an arrow from A to B means B depends on A. Schema v2 and the read library are the hubs; the UI reads through the read library and writes only through the CLI; the CLI writes the overlay that the crawl re-reads.
  L10["L10 Fixtures + host rule<br/>env.sh, lock, fixture app, guard test"]
  L2["L2 Schema v2 + store<br/>model.ts, SQL_SCHEMA, sibling artifacts"]
  L12["L12 Configs, overlay, secrets<br/>measure.json, overlay.json, exemplars/*.json,<br/>storageState"]
  L1["L1 Crawler / collector<br/>screenshots, facts, audits, robots.txt, live hooks"]
  L3["L3 Crawl orchestration<br/>viewports, sets, modes, frontier,<br/>run queue, exemplar batch"]
  L4["L4 Measure<br/>curves, read-time tree, 8 families, flows,<br/>engines, suggester, features, calibration"]
  L5["L5 Ratings<br/>ARIADNE_HOME jsonl, orphans, export"]
  L6["L6 CLI<br/>crawl, queue, measure, priorities, flows,<br/>curves, rate, ui"]
  L7["L7 Read library<br/>src/read, read-time scoring, confinement"]
  L8["L8 UI app<br/>Next.js 16, ~16 views, axe-clean"]
  L9["L9 Python visual (stretch)<br/>measure-visual uv project"]
  L11["L11 Docs / decisions<br/>D4 amended, D7-D11, schema v2"]

  L10 --> L1
  L10 --> L6
  L10 --> L9
  L2 --> L1
  L2 --> L7
  L2 --> L4
  L12 --> L3
  L12 --> L4
  L12 --> L7
  L1 --> L3
  L4 --> L3
  L3 --> L6
  L4 --> L6
  L5 --> L6
  L2 --> L9
  L9 --> L4
  L4 --> L7
  L3 --> L7
  L7 --> L5
  L7 --> L8
  L6 --> L8
  L6 --> L12
  L1 --> L11
  L4 --> L11
  L8 --> L11
```

Three edges look circular but are not:
- **L4 → L3** is the pure functions the crawl calls: StateMatcher, the feature-id function and the suggester rules. It is not measure output.
- **L4 → L7** is `tree.ts` and the curves, applied at read time.
- **L6 → L12** is the CLI writing the uncommitted overlay, which L3 re-reads at checkpoints.

Area grid (the canvas the vertical plan overlays):

```
Layer        | Capture        | Viewports/sets | Modes/frontier | Structure       | Flows           | A11y/consistency | Calibration/ratings | Visual (S)   | Graph (S)
-------------+----------------+----------------+----------------+-----------------+-----------------+------------------+---------------------+--------------+-----------
L1 crawler   | screenshot,mask| per-vp context,| depth=min hops | landmarks,groups| live suggester, | axe/IBM/contrast,|                     |              |
             | required       | robots, excl.  |                | nav, step marks | goal match      | style samples    |                     |              |
L2 schema    | v2 all fields  | crawlSet,class | checkpoint v2  | raw scores,     | suggestions,    | audits, styles   |                     |              |
             |                | set files      |                | app block       | walkthroughs    |                  |                     |              |
L3 orchestr. |                | presets, auto, | modes/budgets, |                 | overlay re-read |                  | exemplar batch      |              |
             |                | crawl sets     | frontier, queue|                 |                 |                  |                     |              |
L4 measure   | 1 raw leaf     | set input      | matcher,       | curves, tree,   | flows, engine A,| 2 families       | curves derive       | Visual family| colour by
             |                |                | features       | 4 families      | suggester       |                  |                     |              | metric
L5 ratings   |                |                |                |                 |                 |                  | jsonl, orphans,     |              |
             |                |                |                |                 |                 |                  | export              |              |
L6 CLI       | measure        | breakpoints    | --mode, queue, |                 | flows accept/   | --audits         | exemplars, curves,  | --visual     |
             |                |                | priorities     |                 | export          |                  | rate                |              |
L7 read lib  | graph, shots   | crawl sets     | progress, queue| read-time score | sugg. merge     |                  | ratings, curves,    |              |
             |                |                | overlay        |                 |                 |                  | batch manifest      |              |
L8 UI        |                | list, detail,  | progress,      | states table,   | flows, sugg.,   | overlays, token  | inspector, review,  | A/B view     | graph view
             |                | switcher,badges| priorities,    | tree, overview, | rejected list   | drift            | SEQ, ease, ratings  |              |
             |                |                | features       | measure action  |                 |                  | list                |              |
L9 python    |                |                |                |                 |                 |                  |                     | AIM + vc     |
L10 fixtures | env.sh, lock   | 900px, robots  | wizard, nav    | hub, dead end   | 3-step flow     | planted issues   | exemplar site       | sample imgs  |
L11 docs     | D4, schema v2  | D9, D11        | D10            | D7              | flows doc       | leaf catalogue   | calibration doc     |              |
L12 configs  |                |                | priorities,    | measure.json    | flayr flows,    |                  | exemplars/*.json,   |              |
             |                |                | overlay        |                 | signed-in+secret|                  | Pantheon targets    |              |
```

---

## 5. Scope Summary

```
HORIZONTAL SCOPE:
  Layers affected: 12 (L9 stretch only)
  Total items: ~150
    L1 ~18 | L2 ~18 | L3 ~20 | L4 ~42 (≈45 leaves counted as 8 families) | L5 ~6 | L6 ~14
    L7 ~14 | L8 ~22 | L9 ~6 | L10 ~14 | L11 ~12 | L12 ~10
  New vs modified: ~95 new (src/measure, src/read, src/crawl incl. robots/queue/frontier, src/ratings,
                   ui/, measure-visual/, scripts/env.sh, configs, curves, data/ratings), ~35 modified
                   (crawler.ts, collect.js, model.ts, store.ts, config.ts, cli.ts, lock.ts, fixtures, docs)
  Files: ~90-100
  Estimated total effort: xlarge (core 69 stories of 0.5-2 days; stretch 9), plus long wall-clock
                          crawl time on dragon (flayr chunks, ≥ 30 exemplar sites at 3 viewports
                          one at a time, signed-in chunks), serialized through the run queue

  LARGEST LAYER: L4 Measure (curves, read-time tree, 6 core families + Path cost, flows, engine A,
                 suggester, features, calibration)
  RISKIEST LAYER: L3 Crawl orchestration (frontier replaces BFS; per-mode budget and depth
                  semantics; endless chunked crawls; overlay re-read; run queue), closely followed
                  by L1 (screenshot timing, audits, robots enforcement in the interceptor,
                  crawl-safety on every change)
  CONTRACT HUB:  L2 schema v2 (§3b #1: every field now, no v3) and L7 read lib (read-time scoring,
                 overlay joins, UI packaging)
```
