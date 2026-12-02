# Design Discussion: ui-complexity-scoring (rev 4 + gate notes)

## 0. Prelude

**NORTH STAR**
- Goal: crawl a fully functional app at every viewport, screenshot every page, and score many complexity metrics, each one separately: items, groupings, levels, interactions between pages, the path and clicks to get there, visual clutter, design consistency and accessibility. Roll them up transparently and combine them only after we learn which ones matter.
- Purpose: judge and help clean designs. Take a complex cluster like flayr to a simple product that keeps all its features: an easy average flow, an advanced mode for the complexity, and guidance (possibly chat driving the UI) that walks users there.
- Audience: builders of any app (flayr first). Scale: internal, tiny.

**PRIOR DECISIONS:** none in the KG. Repo decisions D0–D6 apply. **git_flow:** `main` → `feat/ui-complexity-scoring`.

**Rev 3** reflects the founder's answers at the design gate (2026-11-20):
- Flows are config matchers now, with recorded runs and code-derived routes later.
- No weighted heuristic yet; the basic average comes first.
- Many metrics, rolled up.
- Viewports are fully configurable (desktop, tablet and mobile by default) and can be detected from the app's breakpoints.
- Visual clutter and accessibility come in now.
- The signed-in flayr crawl is in scope.
- Distribution moves to a follow-up epic.

Rev 2's grill and review resolutions still hold (§9) except where rev 3 changes them; those rows are marked.

**Rev 4** (founder, 2026-11-20, after the design gate) adds:
- **Crawl modes.** `full` maps every feature in the site and may run for a very long time, so it's resumable forever. `flows` is goal-directed walkthroughs of the declared flows.
- **Prioritisation.** User-set priorities order the crawl frontier.
- **Flow suggestions.** Ariadne proposes new flows during the crawl and offers to crawl them.
- **Feature inventory.** Every feature found can be ranked and rated.
- **People's ease ratings.** A Single Ease Question (SEQ) score per flow and feature, kept next to the computed metrics.
- **Anchors derived from the first crawls,** not hand-seeded.
- **Fixed answers:** the flayr key flows are sign up → first post, connect an ad account, build a campaign and invite a teammate. Slices 3b, visual and graph view are stretch goals. Default theme only.

See §3a, which supersedes the slice numbering in §3.

## 1. What Are We Doing?

We're taking Ariadne from "Map" to "Map + Measure + Chart, with a UI", built around a **metric tree**.

- **Leaves:** many raw metrics, per state, per flow and per app. Each is measured in its own unit and kept forever.
- **Leaf scores:** each leaf is turned into a 0–1 complexity score using fixed reference points. These are set per metric, per viewport class and per scope (above the fold vs the full page), and versioned as `scoring-curves@N`.
- **Families:** Items, Groupings, Levels, Connectivity, Path cost, Visual, Design consistency and Accessibility. Each family's score is a **plain unweighted mean** of its leaf scores, labelled "basic average", with every leaf visible beneath it.
- **Complexity** (per state, per flow, per app): the basic average of its family scores, labelled the same way and drillable to every leaf.
- **No weights now.** Once 5–10 metrics prove consistent across apps and viewports, a later epic designs the real combined heuristic from what we've learned.

**Viewports are fully configurable.**
- `--viewports desktop,tablet,mobile` is the default set.
- Any `WxH[,touch]` is accepted.
- `auto` reads the app's CSS media-query breakpoints at run time and picks one viewport per breakpoint band.
- Each viewport is its own snapshot. A **crawl set** groups the snapshots of one run, so the UI can compare viewports side by side.
- Every per-state metric is measured for both scopes: **fold** (first viewport) and **page** (whole page).

**Done** means:
- Fixture app: crawl the set, measure, and in the UI rank states and flows by any leaf, family or complexity, per viewport and scope. Every number drills down to its inputs. Tests cover all of it.
- flayr, signed-out **and signed-in** (dev.flayr.social test users), desktop, tablet and mobile: the same, with the real key flows declared. The founder judges whether the rankings match his sense of flayr's complexity.

**Explicitly later:**
- the combined weighted heuristic
- recorded-run flows
- code-derived routes (reading the target's source)
- PostHog real-traffic weighting
- information-scent embeddings
- LLM/UIClip judges
- Guide (walk users through, chat drives the UI)
- Diff
- Distribution (Tauri, `install.sh`, MCP, `agent init`): the follow-up epic "ariadne-distribution"
- Theme variants beyond the crawled theme (as a config dimension, like viewports)

## 2. What I Found

- **Codebase facts from rev 2 still hold:**
  - `addState()` is the screenshot hook.
  - The trailing `sleep` in `settle()` delays the shot.
  - Boxes are in page coordinates.
  - Partial crawls fake structure.
  - Edge traversability is `to != null` plus `note`.
  - `graph.sqlite` is rebuilt on every finish.
  - Readers reject other versions.
  - Tests take the real lock and write to `os.tmpdir()`.
- **Viewports today** are a fixed map in `src/config.ts:97-100` (desktop 1280x800, phone 390x844 touch), and `--viewport` picks exactly one per crawl. A crawl set just runs the crawler once per viewport, in sequence, under one lock and one group id.
- **Breakpoints are discoverable in page.** `document.styleSheets` → `CSSMediaRule.media` gives `min-width`/`max-width` values for same-origin sheets. Cross-origin sheets throw on `cssRules`, so we fall back to `matchMedia` probes at common widths.
- **Lighthouse is the roll-up precedent.**
  - `shared/statistics.js` `getLogNormalScore({p10, median}, value)` (Apache-2.0, no dependencies, about 100 lines) maps a raw value to 0–1 with two fixed control points.
  - Control points are set separately for mobile and desktop in each audit's `defaultOptions`, and versioned through major releases and the scorecalc `curves` table.
  - Its Best Practices category is a plain equal-weight mean.
- **SUM** (Sauro) is the UX precedent: spec-limit normalisation, an equal-weight average, parts always visible.
- **SonarQube** (worst issue sets the grade) and **CodeScene** (opaque formula) are the patterns *not* to copy.
- **Nobody scores above-the-fold against the full page as separate scores.** Ariadne would be first.
- **Accessibility runs in page, during the crawl.**
  - `@axe-core/playwright` (MPL-2.0) and IBM `accessibility-checker` (Apache-2.0) are two engines to A/B.
  - colorjs.io (MIT) does WCAG 2 and APCA contrast from computed styles.
  - Tap-target size comes free from our control boxes (mobile/touch viewports).
  - They need the live page, so they run at state capture, not in `measure`.
- **Visual clutter runs offline over screenshots.** AIM metric modules (MIT; m4 contour density, m7 subband entropy, m8 feature congestion, m21 visual blocks/alignment, m22 white space) against `visual-clutter` (MIT; feature congestion and subband entropy) gives a natural A/B on m7/m8. Both are Python. `uv` 0.13.8 is on dragon, Python 3.14 is system, and AIM targeted 3.7, so the modules will be ported or pinned in a `uv` project.
- **Design consistency** can come from computed styles sampled in the collector: distinct font sizes, font families, text colours and spacing values per state and per app. `@projectwallace/css-analyzer` (MIT) gives stylesheet-level token drift. The research notes it as maintained.
- **Signed-in flayr** is dev.flayr.social with Clerk test users via `storageState` (D1, README). The credential comes from the founder through a secure prompt and is never committed.

## 3. My Proposed Approach

The slices are vertical. Each one leaves a working, demoable Ariadne and grows the UI with it.

**Slice 0: host rule.** Unchanged from rev 2.
- `ARIADNE_LOCK` → `ARIADNE_HOME` → `~` lock resolution (machine-wide, D4 amended).
- `scripts/env.sh` (`TMPDIR`, `ARIADNE_HOME`, `PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `UV_CACHE_DIR`, a sandbox `HOME`).
- A guard test that the sandbox `HOME` stays empty.

**Slice 1: capture foundation.**
- **Schema v2**, one bump:
  - `State.screenshot { path, kind, width, height, scrollX, scrollY, format }`
  - `Control.required`
  - `State.fold { controlCount… }` is not stored; it's derived from the boxes. Only raw facts are stored.
  - `Snapshot.viewport` adds `class` (desktop | tablet | mobile | custom)
  - `Snapshot.crawlSet` (group id)
  - `Snapshot.theme`
  - `stats.screenshotSec`
- **Viewports.**
  - `--viewports` accepts a list, presets, `WxH[,touch]` or `auto`.
  - The default presets are desktop 1440x900, tablet 768x1024 (touch) and mobile 390x844 (touch). They're configurable, and the old `phone` name is an alias.
  - `ariadne breakpoints <url>` prints the detected bands; `auto` uses them.
  - A crawl set runs the viewports in sequence.
- **Screenshots.**
  - Full-page WebP (PNG above 16,383 px), taken right after the final collect. The politeness sleep moves to before each action.
  - `animations: 'disabled'`.
  - Masks: `ignoreSelectors`, configured selectors, and password fields always.
  - `excludeRoutes`.
  - Screenshot time counts against the budget.
- **Fixture app:** required-field form, a 3-step flow ending on a risky Publish, a dead end, a hub, a tall page, a low-contrast block, small tap targets, and a CSS breakpoint at 900px.
- **UI shell:** `ui/` on Next.js 16 standalone, following portunus/ui.
  - Loopback bind and a bind test; `proxy.ts` checks Host on all methods; path-traversal guard.
  - Views: Crawl sets/snapshots list, and State detail with the screenshot and a box overlay, plus a fold line drawn at the viewport height.
  - A viewport switcher that jumps to the same state in another viewport, matched by route + dialogs + tabs.
  - `ariadne ui` launcher. Playwright e2e.
- **Data access:** a shared read-only `src/read/`; compute and write go through the CLI (D8).
- **Re-crawl:** book flayr signed-out on dragon (desktop, tablet, mobile).

**Slice 2: metric tree core + Items/Groupings/Levels/Connectivity + tables.**
- **`src/measure/curves.ts`.** Port `getLogNormalScore`, keep the Apache-2.0 header, and invert it so that higher means more complex.
  - Anchors are `simple` (score 0.1) and `typical` (0.5) in the leaf's own unit. Bounded ratios use a clamped linear map instead.
  - Anchors are keyed by leaf × viewport class × scope.
  - `curves/scoring-curves@1.json` gives every anchor a `rationale`, initially hand-seeded from guidance and judgement. They're recalibrated only in a new version, with a changelog entry.
- **`src/measure/tree.ts`.** Families are unweighted means of applicable leaves. A leaf that doesn't apply gets weight 0, and a leaf that fails makes the family `null` rather than a partial mean. Complexity is the unweighted mean of families. Everything is labelled `basic-average`.
- **Leaves** (per state, for both fold and page scopes):
  - **Items:** interactive controls; by group (actions, inputs, links, navigation); required inputs; risky actions; hidden controls (progressive disclosure); headings; text length; text density; open dialogs; choice cost (Cockburn 2007 model, seconds).
  - **Groupings:** landmark regions; distinct control clusters (geometric clustering of boxes); headings-to-sections ratio; list/table groups; maximum controls in any one group.
  - **Levels:** fewest steps from the start (graphology `MultiDirectedGraph` over traversable edges); discovery depth (informational).
  - **Connectivity:** out- and in-degree (traversable); dead end; betweenness. At app level: compactness, stratum, share of states at levels ≥ k.
- **Coverage flags** (complete / partial / unexplored) on every structural leaf, and app-level ratios on partial crawls.
- **Output and config.**
  - Outputs: `runs/<id>/scores.json` and `scores.sqlite`, separate files, atomic writes. They record the graph hash, the `scoring-curves` version and the resolved measure config, and refuse to run against a stale graph.
  - `configs/<target>.measure.json` holds flows and presets. The curves version is picked when scores are read, never in the measure config (outline Decision 1).
  - `ariadne measure <run-dir | crawl-set>`.
- **UI.**
  - **States** table: sortable by any leaf, family or complexity; viewport and scope toggles; group-by-route toggle; coverage badges.
  - **Metric tree** panel on State detail: complexity → families → leaves, with the raw value, unit, anchor and score.
  - Viewports side by side: the same route across desktop, tablet and mobile.

**Slice 3: flows + path cost.**
- **Automatic flows:** one to every state, the cheapest path from the start ("how do I get here"). **Config flows** use StateMatchers `{route, title, heading, dialog, control:{role,name}}` as `from`, `to` and `via`. When several states match, use the cheapest, and the last step may be a blocked control.
- **Engine A**, behind `PathCostEngine.time(path, preset) → {seconds, operators[], engine, version}`:
  - KLM, with touch-KLM for touch viewports
  - Fitts from boxes
  - a scroll operator for targets outside the current viewport
  - M placed by KLM rules
  - choice time per screen on the path
- **Path selection:** Dijkstra with an approximate cost, then the chosen path is re-timed exactly. Fewest hops is also reported.
- **Path cost leaves:** steps, clicks, typing, selects, scrolls, screens, branches, predicted seconds.
- **UI:** a Flows table and Flow detail (step thumbnails, operator breakdown, blocked last control highlighted), compared across viewports.

**Slice 3b: engine B spike (timeboxed, droppable).** Cogulator's modeling engine re-times the same paths behind `PathCostEngine`. The A/B shows both engines side by side.

**Slice 4: accessibility + design consistency (in-crawl, JS).**
- At state capture, run **axe-core** and **IBM checker**, two engines, A/B. Store their violation counts by impact and rule, element boxes included, in v2 `State.audits`.
  - This is a v2 field, so it ships with Slice 1's bump as `null` until enabled. That avoids a v3.
- **Contrast** from computed styles via colorjs.io: WCAG 2 and APCA failures per state.
- **Tap targets** below 24/44 px on touch viewports, from boxes.
- **Design consistency:** the collector samples computed styles for distinct font sizes, families, text colours and spacing values per state; `css-analyzer` gives the app-wide token counts.
- New families: **Accessibility** and **Design consistency**. UI overlays draw violation and contrast boxes on the screenshot.
- `crawl-safety` applies: the audits are read-only in page, and the time they add counts against the budget.

**Slice 5: visual clutter (offline, Python, A/B).**
- `measure-visual/` is a `uv` project (pinned, with its venv and cache under `/pantheon` via `env.sh`). It contains:
  - the ported AIM m4/m7/m8/m21/m22 metrics plus colourfulness
  - the `visual-clutter` package (feature congestion and subband entropy) as engine B for m7/m8
- `ariadne measure --visual` runs it over screenshots, cropping to the fold and page scopes.
- New family **Visual**, with an A/B view of AIM against visual-clutter.
- Port fidelity is checked on AIM's own sample images, where they're available.

**Slice 6: signed-in flayr.**
- `configs/flayr-dev-signed-in.json` points at dev.flayr.social. The test-user `storageState` lives under `ARIADNE_HOME/secrets/`, obtained through the founder's secure prompt, git-ignored and never logged.
- Declare the four real key flows in `flayr.measure.json`: sign up → first post (two joined segments, §3b #4), connect an ad account, build a campaign, invite a teammate.
- Crawl desktop, tablet and mobile in resumable chunks on dragon, then measure everything.
- Gated by `security:plan-audit`.

**Slice 7: app graph view.**
- Cytoscape + elkjs in a worker: route compound nodes, a toggle for inferred edges, focus+neighbourhood.
- Colour by any leaf, family or complexity on a colourblind-safe scale with a legend; filters.
- Last, because nothing depends on it.

## 3a. Rev 4: crawl modes, suggestions, features, ratings, calibration (supersedes slice numbering)

**Slice map (rev 4):**

| # | Slice | Core/stretch |
|---|---|---|
| 0 | Host rule | core |
| 1 | Capture foundation: v2 schema, viewports, crawl sets, `auto` breakpoints, screenshots, fixture app, UI shell | core |
| 2 | **Crawl modes + priority frontier + feature inventory** (new) | core |
| 3 | Metric tree core: Items, Groupings, Levels, Connectivity, raw-value tables (old S2) | core |
| 4 | Flows: config + auto, engine A path cost, **flow suggestions + accept loop** (old S3, extended) | core |
| 5 | Accessibility + design consistency (old S4) | core |
| 6 | **Calibration + people's ratings**: derive `scoring-curves@1`, SEQ ratings in the UI (new) | core |
| 7 | Signed-in flayr: 4 key flows, `flows` then `full` at 3 viewports (old S6) | core |
| S1 | Cogulator engine B (old 3b) | stretch |
| S2 | Visual clutter, Python (old S5) | stretch |
| S3 | App graph view (old S7) | stretch |

**Slice 2: crawl modes, priority frontier, feature inventory.**
- **Modes:**
  - `--mode full` explores every reachable state. The budget is unlimited by default, run as `--session-limit` chunks and resumed until the queue is empty.
  - `--mode flows` runs a goal-directed best-first search towards each declared flow's `to` matcher. It stops when every flow is reached or the budget runs out.
  - `--mode full --flows-first` runs the walkthroughs first, then keeps mapping everything.
- **Priority frontier.** The FIFO `queue: string[]` becomes a deterministic priority queue that is stored in the checkpoint. A state's priority is the sum of:
  - (a) user priorities: route or feature patterns with weights, from `configs/<target>.priorities.json` or `--priority`
  - (b) the flow-goal heuristic: how well a control name or route matches the goal's matcher terms, plus whether the route prefix leads towards the goal
  - (c) a depth penalty
  - (d) a novelty bonus for unseen route templates

  Ties are broken by discovery order, so the same inputs give the same crawl. No LLM is involved (D1). This is recorded as D10, amending D1's BFS.
- **Feature inventory.**
  - A *feature* is a navigable area: the top-level navigation entries (landmark `navigation` links and buttons), their route-prefix subtrees, and any dialog or wizard reached from them.
  - It's derived after the crawl and refined as suggestions are accepted.
  - Written to `features.json` per snapshot as `{id (stable: route prefix + nav label), name, states[], flows[], coverage}`. Every feature is rankable.
- **Never-ending crawls stay safe.** Politeness and safety are unchanged (D3, D4): the per-route cap still applies, `excludeRoutes` still applies, and the run stops cleanly at every chunk boundary.

**Slice 4 additions: flow suggestions and the accept loop.**
- **Suggester** (deterministic rules, run on each new state). It proposes a flow when it sees:
  - controls named with creation or connection verbs (create, new, add, invite, connect, build, set up, upload)
  - a form with a submit (blocked or not)
  - a wizard or stepper ("Step n of m", `aria-current="step"`)
  - a dialog titled "Create …" / "New …"
  - a high-betweenness entry into an unexplored subtree

  Each suggestion is `{id, name, from, to (StateMatcher), evidence, featureId, score}` and is written incrementally to `runs/<id>/suggestions.json`.
- **Offer:**
  - The CLI prints new suggestions as they appear, and `ariadne flows list|accept|reject <id> [--priority n]` manages them.
  - The UI has a Suggestions panel with Accept and Priority actions. Writes go through the CLI (D8).
  - Accepted flows go into `configs/<target>.measure.json`, which is shared with the crawl. A running crawl re-reads accepted flows and priorities at each checkpoint and re-prioritises its frontier. Chunked crawls pick them up on the next chunk.

**Slice 6: calibration and people's ratings.**
- **Calibration.**
  - Until calibrated, every leaf shows **raw values only** and leaf scores are `uncalibrated`. Raw tables and rankings work from Slice 3 on.
  - `ariadne curves derive --from <crawl-sets…> --name scoring-curves@1` sets each anchor (leaf × viewport class × scope) from the observed distribution across the chosen crawls: `simple` = p10, `typical` = median. The sources and n are recorded with each anchor.
  - The founder reviews the re-grade diff in the UI and accepts the version once it's reasonable. Calibration is continuous: derive, diff, accept, repeat (see the H/V-gate notes in §3b).
- **Caveat.** Deriving anchors only from flayr would make flayr "typical" by definition. The derivation set must include the fixture app and at least two other UIs: sibling Pantheon gods first (portunus against its dev vault, mnemosyne, heimdall) and public sites later.
- **People's ratings.**
  - The UI asks the Single Ease Question ("Overall, this task was…", 1 very difficult to 7 very easy), with an optional comment, per flow, feature or state.
  - Stored as `ratings/<target>.jsonl` under the runs root: `{subject: flow|feature|state, subjectId (stable ids: flow name, feature id, state signature), viewport, rater, seq, comment, at, snapshotId}`. Written through `ariadne rate`.
  - Tables show "people's ease" (mean SEQ, n) next to the computed complexity, so disagreements stand out. This is the ground truth the later combined heuristic will be fitted to.

**Slice 7 (signed-in flayr).** Run `--mode flows` for the four key flows at desktop, tablet and mobile. Then `--mode full --flows-first` in resumable chunks on dragon, scheduled under load limits. Accept suggested flows as they appear, and collect people's SEQ ratings on the four flows.

## 3b. Planner resolutions (H/V round, 2026-11-20)

These answer the TPM's PLANNER QUESTIONs (vertical-plan §5). Where this section conflicts with §3, §3a or §4, this section wins.

1. **v2 carries every field the epic needs**, nullable until filled:
   - **Snapshot:** `State.screenshot`, `Control.required`, landmark/group membership and nav membership on controls, step markers (`aria-current="step"`, "Step n of m"), `State.styles` (sampled computed styles), contrast samples, `State.audits`, and `Snapshot.{viewport.class, crawlSet, theme, mode, configHash, measureConfigHash, exemplar, robots}`.
   - **Stats:** `stats.{screenshotSec, auditSec, styleSec}`.

   `schema-v2-contract` pins the full list. No v3 in this epic.
2. **`scoring-curves@1` is derived, never hand-seeded.** Every "hand-seed" mention in §3 and §4 is superseded by §3a and §6. Until 6b, leaves are raw-only and `uncalibrated`. Ranking by raw leaf works from 3a; ranking by family or complexity works after 6b. The UI says so plainly.
3. **Families added after the freeze** (S2 Visual) stay `uncalibrated` until a deliberate `scoring-curves@2`.
4. **Four key flows.** "Sign up → first post" is measured as two joined segments: signed-out sign-up, then signed-in first post ending at the blocked Publish. The role switch is a declared seam, not a crawl step.
5. **Anchors.** `simple` = the **median** of the exemplar ("good") distribution; `typical` = the median of the broad set. Each anchor records its sources and n, and anchors with few exemplars are flagged `exemplar-thin`.
6. **The fixture app is for tests only**, never part of the calibration set (it's synthetic).
7. **Third-party crawling:**
   - robots.txt is honoured for **every** target, with an explicit per-config opt-out for our own targets (flayr, Pantheon UIs).
   - The third-party politeness floor is 3000 ms.
   - "Large" exemplar set means ≥ 30 sites.
   - In-page axe/IBM audits on third-party pages are read-only and allowed.
   - Third-party screenshots stay local under the runs root and are never committed.
   - All of this is under gate G2.
8. **Accepted flows and priorities** go into an overlay at `ARIADNE_HOME/targets/<target>/overlay.json`, not into the git-tracked config. A running crawl re-reads the overlay at checkpoints. `ariadne flows export` writes accepted flows into `configs/<target>.measure.json` for committing. The UI never writes tracked files. The same pattern applies to curves: versions and the `current` pointer live in `ARIADNE_HOME/curves/`, and `ariadne curves export` commits them (outline Decision 1, founder-affirmed).
9. **Features during a crawl** use a live route-prefix approximation. The final `features.json` is derived after the crawl.
10. **Ratings live at `ARIADNE_HOME/ratings/<target>.jsonl`**, not in the git-ignored runs root. `ariadne ratings export` produces a committable copy under `data/ratings/`, holding rater names only (no other personal data).
11. **Escalations** are merged in cycle state:
    - `security:plan-audit` (now **major**) covers the UI shell, UI write paths, third-party and Pantheon crawls, and credentials, through gates G1, G2 and G3.
    - `ui:major` covers every UI story through a single `/design` pass before Step 1c.
    - `performance:audit` adds checkpoint rewrite cost on endless crawls.

**H/V gate (founder, 2026-11-20).** Approved as planned, with two changes:
- **Split into two epics.** `ui-complexity-scoring` (this epic) covers steps 1a–4b plus stretch S1 (Cogulator) and S3 (graph view). `ariadne-calibration` (`.pHive/epics/ariadne-calibration/`) covers steps 5a, 5b, G2, 6a–6c, G3, 7 and stretch S2 (visual clutter). The shared docs stay here.
- **Calibration exit rule:** calibration crawls may start after **5 completed flayr chunks**, or earlier if the crawl completes. This supersedes the TPM's 80% / 10 chunks.

**Calibration is continuous** (founder, 2026-11-20): "create it to enable re-evaluation, then actively and consistently update, re-grade and rebalance; get to a point we deem reasonable, and keep crawling and upgrading as we go."
- Curves are routine, versioned artifacts, not a one-time freeze. `ariadne curves derive` can be re-run whenever new crawls land. It proposes `scoring-curves@N+1` with a **re-grade diff**: which states, flows and features move, and by how much.
- The founder accepts a version once it is "reasonable". Accepting makes it the `current` pointer. Older versions stay selectable for comparison.
- **Re-grading is free.** `scores.json` stores raw values only, and the tree is applied at read time with the selected curves version, so a new version re-grades every snapshot with no re-crawl and no re-measure.
- **Rebalancing** covers new anchors, new leaves, new families and, later, weights. Each is a new curves or tree version recorded with its derivation sources.
- **Epic 1** needs only the contract: read-time scoring with a selectable curves version, raw-only storage, and a `current` pointer. **Epic 2** turns 6b into this loop (derive → diff → accept), replacing "freeze v1".

## 4. What Could Go Wrong

- **High (rev 4): a full crawl never finishes, and every structural score stays partial.**
  - Mitigation: coverage flags, priorities so the important areas finish first, chunked resumable runs, and reporting "complete by feature" rather than all or nothing.
- **High (rev 4): goal-directed search misses flows whose labels don't match their goals.**
  - Mitigation: the walkthrough falls back to full-mode expansion within the goal's feature, and flows that weren't found are reported as such, never silently dropped.
- **Medium (rev 4): a suggestion flood.** Rank suggestions by score, dedupe them by `to` matcher and feature, and cap how many are shown.
- **Medium (rev 4): too few ratings to mean anything.** Show n; SEQ is meaningful from about 5 raters per task. This epic only collects them; using them comes later.

- **High: scope.** Eight metric families, three viewports, signed-in crawling and a UI in one epic.
  - Mitigation: each slice is shippable. Slices 3b, 5 and 7 can move to a follow-up without breaking the tree. The tree is designed for families arriving later.
- **High: anchors make scores look objective.** Superseded wording: anchors are now derived (exemplar median / broad median) and re-derived continuously, never hand-seeded.
  - Mitigation: every anchor has a rationale; the version is stamped on every score; raw values are canonical; the UI shows "basic average" and the anchors.
  - Recalibrate from the flayr and fixture crawls in `scoring-curves@2`, and do it deliberately.
- **High: partial crawls distort structure.** Coverage flags, plus resumable chunks to get flayr crawls complete.
- **High: crawl time.** Three viewports × (screenshot + axe + IBM + contrast + styles) per state.
  - Mitigation: measure per-step time in `stats`, make audits toggleable per run, and use resumable chunks scheduled on dragon. Budgets are sized from the first re-crawl.
- **Medium: credential and screenshot exposure.** Signed-in pages and test-user storageState. Masks, git-ignored secrets under `ARIADNE_HOME`, a loopback Host check on GET, and the `security:plan-audit` escalation.
- **Medium: AIM port fidelity.** Python 3.7-era code on 3.14 with current numpy/scipy/opencv. Mitigation: a pinned `uv` project, sample-image checks, and visual-clutter as a cross-check.
- **Medium: breakpoint detection.** Cross-origin sheets can't be read. Fall back to `matchMedia` probes; `auto` is an assist, and explicit viewports always work.
- **Medium: two a11y engines disagree.** That's the point of an A/B. Show both and don't merge them.
- **Medium: the same state across viewports.** Matching by route + dialogs + tabs is approximate (mobile menus differ). Show it as "same route", not "same state".
- **Low:** Botafogo formulas from memory (check them, hand-computed tests); Cogulator (spike).

## 5. Dependencies and Constraints

- **CLI** (pure JS, Node ≥ 22.5): Playwright 1.64.1, `graphology` family, `@axe-core/playwright`, `accessibility-checker`, `colorjs.io`, `@projectwallace/css-analyzer`.
- **Python:** `measure-visual/` via `uv` only.
- **`ui/`:** `next`, `react`, `cytoscape`, `elkjs`.
- **Cross-cutting concerns:**
  - `crawl-safety`: Slices 0, 1, 4 and 6
  - `snapshot-schema-sync`: Slice 1, with all v2 fields up front including `audits`
  - `documentation`: every slice (D4 amended; D7 metric tree and curves; D8 UI data access; D9 viewports and crawl sets)
- **Escalations:** `ui:major` (pre-exec), `security:plan-audit` (pre-exec, now including Slice 6 credentials), `performance:audit` (post-exec).
- **Founder inputs:** the Clerk test-user credential (Slice 6), the flayr key-flow list (Slice 6), and acceptance of each `scoring-curves@N` (Epic 2 step 6b; continuous, a review, not a blocker).

## 6. Open Questions

Answered 2026-11-20:
1. **flayr flows:** sign up → first post, connect an ad account, build a campaign, invite a teammate.
2. **Anchors:** derived from the first crawls (§3a, Slice 6).
3. **Stretch:** Cogulator, visual and graph view may slip.
4. **Theme:** default only.

5. **Rater identity:** a free-text name per rating, remembered in the browser.
6. **Calibration set:** "all of the above". flayr, the Pantheon UIs (portunus against its dev vault with masks, mnemosyne, heimdall), plus **a large set of public examples of good design**, because the founder considers our own UIs poorly designed.

Consequences for Slice 6:
- **Exemplar set.** Curated in `configs/exemplars/*.json`, tagged `exemplar: good`.
- **Crawl rules for third-party sites:**
  - signed-out only
  - `robots.txt` respected (new: the crawler doesn't check it today, so this is a safety addition for third-party targets)
  - small budgets (a few pages each)
  - nothing pressed (D3 unchanged)
  - the slowest politeness setting
  - never more than one site at a time
- **Anchor rule.** `simple` comes from the exemplar ("good") distribution and `typical` from the broad set's median. That way a score reads "how far from good design", not "how far from average". Each anchor records which sets it came from.
- **Limitation.** Public exemplars are mostly signed-out marketing and docs pages. App-interior anchors (dashboards, editors) will lean on the Pantheon UIs and flayr until signed-in exemplars exist. This is flagged on those anchors.

## 7. Verification Strategy

```
VERIFICATION PLAN:
  Tools: node:test via tsx + Playwright Chromium (fixture app); Playwright Test for ui/ e2e (prod build,
         stub `ariadne`); pytest via `uv run` for measure-visual; tsc; scripts/env.sh sandbox
  Platforms: Chromium at desktop 1440x900, tablet 768x1024 touch, mobile 390x844 touch, plus a custom
             WxH and `auto` (fixture breakpoint at 900px); Chromium for UI
  Automated:
    - host rule guard (sandbox HOME untouched)
    - v2 round-trip; v1 rejected; crawl set groups 3 snapshots; breakpoint detection finds 900px
    - screenshot per new state; sampled boxes align; fold line at viewport height; masks applied
    - crawl-safety: risky fixture controls unpressed, mutating requests aborted, audits read-only
    - curves: getLogNormalScore parity with Lighthouse on its own examples; anchors versioned
    - tree: unweighted means, non-applicable leaves excluded, a failing leaf gives null family
    - each leaf on hand-built graphs/pages with hand-computed answers (levels, dead ends on complete
      states, compactness/stratum, clusters, choice cost, KLM/Fitts/scroll, tap targets, contrast)
    - flows: matcher precedence, cheapest-of-many, blocked last step, auto-flow to every state
    - axe + IBM both report the fixture's planted violations; visual metrics on AIM sample images
    - scores.json staleness refusal; UI bind/Host/path-traversal; every view renders fixture data
  Manual:
    - flayr signed-out + signed-in, 3 viewports, on dragon; founder reviews rankings per viewport and scope
  Not verifying: the later combined heuristic, absolute predicted seconds, human-rating validity,
    distribution
```

## 8. Scale Assessment

```
SCALE ASSESSMENT:
  Files affected: ~80 (src crawler/collector/config/model/store/cli; src/measure ~20; src/read;
                  measure-visual ~10 py; ui ~30; tests/fixtures ~12; configs, curves, docs)
  Subsystems: crawler + collector (viewports, screenshots, audits, styles), schema/store, measure stage
              (metric tree + 8 families + curves + flows/engines), Python visual step, UI app,
              signed-in config/secrets, tests/fixtures, decisions D4/D7/D8/D9
  Migration required: yes (schema v1 → v2; nothing on disk)
  Cross-team coordination: no (founder supplies credentials, flows, anchor review)
  Unknowns: 6 (AIM port, breakpoint detection on real sites, crawl time at 3 viewports with audits,
            flayr crawl completeness, Botafogo check, Cogulator)

  RECOMMENDATION: Needs structured outline (Large)
  RATIONALE: Many families over one metric-tree contract, a schema bump that must carry every field,
  3 viewports, a Python step and a UI; contracts (v2 schema, scores.json, curves, StateMatcher,
  PathCostEngine, crawl set) must be pinned before stories.
```

## 9. Revision notes

Rev 2 resolutions (grill round 1 and team review) all still stand, except where rev 3 supersedes them:

| Item | Rev 3 change |
|---|---|
| U1/U2: composite per state/flow, frozen percentile corpus, weight sets, trust badge | **Superseded.** Founder: no weights now. Fixed versioned anchors (Lighthouse-style) replace the corpus, so scores no longer depend on a growing corpus (this is what U2 needed). Basic averages replace weight sets. The combined heuristic moves to a later epic. Choice cost stays only in Items. |
| P2: a11y/contrast deferred | **Reversed.** Founder: add accessibility and visual now (Slices 4 and 5). |
| Q3: distribution | Confirmed as the follow-up epic "ariadne-distribution". |
| Q4: signed-in flayr | Confirmed: Slice 6, with credentials via a secure prompt. |
| V3: dimension names | Now 8 families: Items, Groupings, Levels, Connectivity, Path cost, Visual, Design consistency, Accessibility. CONTEXT.md updated to match. |
| Screenshots | Full-page WebP by default (founder). |
| Viewports | Configurable; default desktop, tablet and mobile; `auto` from breakpoints; crawl sets; fold vs page scope (founder). |
| Flows | Config matchers plus automatic flows to every state now; recorded runs and code-derived routes later (founder). |
| Rev 4: crawl modes / priorities | `full`, `flows` and `--flows-first`; deterministic priority frontier (D10 amends D1 BFS) (founder). |
| Rev 4: suggestions | Rule-based suggester with an accept loop through CLI and UI; a running crawl re-reads accepted flows at checkpoints (founder). |
| Rev 4: features + ratings | Feature inventory; SEQ ratings per flow, feature or state, shown next to computed complexity (founder). |
| Rev 4: anchors | Derived from crawls across a broad set: `simple` = exemplar median, `typical` = broad median (§3b #5). Continuous derive → diff → accept, not frozen (founder). |
