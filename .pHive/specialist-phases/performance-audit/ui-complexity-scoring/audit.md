# Performance Audit: ui-complexity-scoring (post-exec `performance:audit`)

**Artifacts reviewed:** lane `ops` (`/pantheon/code/worktrees/ariadne/lane-ops`, branch `lane/ops` = `feat/ui-complexity-scoring` at `e2fd173`).
Stories in scope (cycle-state escalation): screenshot-capture, ui-graph-view, priority-frontier, crawl-mode-full,
flow-suggester, metric-tree-rollup, ui-states-table, crawl-run-queue.
**Reviewer:** Hive performance-reviewer. **Date:** 2026-11-27. **Host:** dragon, 32 cores, 125 GB RAM, Node v24.18.1,
Playwright 1.64.1 headless Chromium. `/pantheon` had 13 GB free (92% used).
**Inputs:** the flayr crawl set `flayr-signed-out-set-20261124T035351Z` (desktop 153, tablet 156, mobile 122 states), copied
read-only from `lane-measure/runs` into scratch. Other inputs were synthetic sets built from it (×4, ×10, ×33), the repo
fixture apps (`test/fixtures/server.ts` and `test/fixtures/exemplar-site.ts`), and the production standalone UI build of
`e2fd173` (`lane-ui2/ui/.next`, built 06:29 from the 06:28 commit, used read-only). No external site was crawled.
**Load:** the 1-minute load average (`load1`) is given next to every timing. The host was shared and the load moved
between 2.4 and 30 during the audit. Each timing is a median of repeated runs unless it says otherwise.

---

## Findings

### Major (blocks ship)

- `src/crawler.ts:1384` (`checkpoint()`: `JSON.stringify(cp)`) and `src/store.ts:13` (`writeGraphJson`: `JSON.stringify(graph, null, 2)`). **Whole-graph serialization hits V8's maximum string length below the default full-mode state ceiling** [severity: major] [category: allocation, io].
  - **Impact.** Each write builds the whole graph as one string. V8's limit is 2^29−24 = 536,870,888 characters.
    - graph.json is pretty-printed at about 64 KB per state at flayr desktop density, so it **throws `RangeError: Invalid string length` between 8,200 states (526.7 MB string, written) and 8,500 states**.
    - checkpoint.json takes about 39 KB per state, so it **throws between 13,600 states (534.3 MB, written) and 13,750 states**.
    - The default `budget.hardMaxStates` is **20,000** (`src/config.ts:249`), and `MAX_HARD_MAX_STATES` is 1,000,000.
  - **What happens past each limit:**
    - Past about 8.4k states, every session end throws in `finish()` after the checkpoint. graph.json is never rewritten, but measure, the UI and the run queue all read graph.json.
    - Past about 13.7k states, the first checkpoint of every session throws, so a full or queued crawl wedges and can make no further progress.
    - At mobile density (33 KB per state in the checkpoint), the limits are about 10k and 16k states.
  - **Reachability.** Full mode is still capped at `perRouteCap` (6) states per route. Reaching 8.4k states therefore needs about 1,400 or more distinct routes, such as a docs or catalogue site. flayr has 79 to 90 routes, so the flayr chunks are not affected.
  - **Measured:** `out/checkpoint-bench-*.jsonl`, at load1 4.6 to 11.6.

### Moderate (log for a follow-on epic)

- `src/crawler.ts:1352-1387` (`checkpoint()` after every explored state, `src/crawler.ts:1946` and the loop). **checkpoint.json is a full rewrite per state: O(N) per write, O(N²) per crawl** [severity: moderate] [category: io, complexity].
  - **Per-write cost.** Each write takes about 0.25 ms per state in the graph (stringify about 78% of it, write about 22%):

    | States | Write time | load1 |
    |---|---|---|
    | 153 | 38 ms | 4.6 |
    | 500 | 130 ms | 4.6 |
    | 1,000 | 252 ms | 4.6 |
    | 2,000 | 501 ms | 4.5 |
    | 5,000 | 1.23 s | 4.7 |
    | 8,200 | 2.35 s | 11 |
    | 13,000 | 3.2 s | 7.3 |
  - **Cumulative cost.**
    - To 1,000 states: about 125 s of writes.
    - To 5,000 states: about 52 min, and about **490 GB of logical writes** (Σ 39 KB × N).
    - To 13,000 states: about 5.9 h and about 3.3 TB.
  - **Against the crawl's own R3 threshold.** `lane-measure/docs/runs/2026-11-24-flayr-signed-out-full-chunks.md` files a frontier-only checkpoint at a checkpointSec/timeSec ratio of 0.10.
    - At the 13.8 to 22 s per state of the measured chunks, a quiet host reaches 0.10 at **about 5,500 states**.
    - The ratio of 0.0128 in that doc came from a chunk at load 45 to 58. There, one write cost 7.7× the quiet-host figure (13.8 s over 47 writes at 156 states, against 38 ms). At that load, 0.10 is reached at **about 700 states**.
    - Measured ratios on the six flayr members are 0.0005 to 0.0058 (checkpointSec/elapsedSec).
- `ui/app/components/AppGraph.tsx:449-451` and `:68-71`. **Graph view: the ELK layout re-runs on every page load, and the 4,000-edge cap withholds the canvas from about 380 states at flayr desktop density** [severity: moderate] [category: caching, complexity].
  - **Layout cost.** Fresh context per load, 1440x900:

    | States | Route compounds | Drawn edges | Layout | Time to interactive | load1 |
    |---|---|---|---|---|---|
    | 153 (real flayr desktop) | 90 | 1,603 | 2.74 s | 3.24 s | 3.5 to 3.8 |
    | 488 (mobile ×4) | 300 | 2,604 | 7.72 s | 8.44 s | 4.4 to 4.7 |
    | 624 (tablet ×4) | 348 | 3,764 | 10.9 to 11.2 s | 11.8 to 12.1 s | 4.1 to 4.3 |
  - Layout costs about 17 ms per state. The 2026-11-23 note measured 13 s at 500 states and 26 to 31 s at 1,000.
  - Nothing caches the positions: the same `graphHash` is laid out again on every visit.
  - flayr desktop draws **10.5 edges per state**, so `MAX_EDGES = 4000` is hit at about 380 states. Desktop ×4 (612 states, 6,412 edges) rendered "too large" in 0.39 s.
- `src/read/scores.ts:218-245`, `:379-411` and `ui/app/snapshots/[id]/states/page.tsx`. **States table: every request reads and hashes whole files, and the HTML is unpaginated** [severity: moderate] [category: io, caching].
  - **Server latency.** Measured with curl, without compression. Cold is the first request; warm is the median of the repeats.

    | Set | States per member | Cold | Warm | load1 |
    |---|---|---|---|---|
    | Real flayr | 122 to 156 | 65 to 150 ms | 50 to 90 ms | 2.8 |
    | ×10 | 1,220 to 1,560 | 0.85 to 1.03 s | 0.54 to 0.74 s | 2.6 |
    | ×33 | 4,026 to 5,049 | 3.5 to 4.4 s | 2.2 to 2.9 s | 2.6 to 2.9 |
  - With gzip, the warm requests take 0.12 s, 1.06 s and 3.8 s (load1 10.5).
  - **Browser page load.** 0.27 to 0.31 s for the real set (load1 3.5), 3.1 s at ×10 (load1 10.2), and 15.3 to 15.6 s at ×33 (load1 12.3 to 13.1). At load1 19 to 30, ×33 took 28 s.
  - **Where the time goes at 5,049 states.** The scoring itself is cached by content: `loadScores` takes 2.9 s cold and 0.68 s warm.
    - Of the warm 0.68 s, **515 ms is reading and sha256-ing scores.json (369 MB) and graph.json (309 MB)** on every request.
    - `leafQuantiles` takes another **272 ms** (it re-reads and re-hashes the member's scores.json).
    - The rest is rendering **44 MB of HTML: 9 KB per row, 57 DOM nodes per row, 288,691 nodes**.
  - On real flayr data: loadScores warm takes 10 to 15 ms, quantiles 2 ms, and read plus hash 7 ms.
  - The ×10 and ×33 scores.json files are an upper bound. The synthetic copies are chained, which doubles the auto-flow path length (6.6 steps against 3.4). Real scores.json is about 20 KB per state.
- `src/read/sets.ts:125-135` and `:205-245` (`readRun` and `summarizeRun`, used by `listRuns` for the home page). **The crawl-sets listing fully parses every run's graph.json and hashes every scores.json on each request, with no cache** [severity: moderate] [category: io, caching].
  - The cost is about **5 ms per MB** of graph.json plus scores.json on disk:
    - **168 to 321 ms** for the 3 real members (33 MB), load1 10.7.
    - **9.3 to 13.0 s** for 12 runs (2.35 GB), load1 10.6. Measured through the UI, `/` took 10.0 to 10.2 s per request with the same root (load1 11.2 to 11.6).
  - **Projection.** A 30-site, 3-viewport exemplar batch is 90 members of about 11 MB each (about 1 GB), which puts the home page at about 5 s.
- `src/crawl/queue.ts:1-30` (one worker, one lock owner, members round-robin). **The run queue serializes crawls that are wait-bound** [severity: moderate] [category: io; wall-clock only].
  - A crawl's whole process tree (node plus Chromium) uses a mean of **0.048 cores** on the exemplar fixture (92.6 s wall, 4.4 CPU s) and **0.058 cores** on the app fixture (707 s wall, 41.3 CPU s). That is about 0.2% of the 32 cores. Load1 was 8 to 12.
  - **Serial wall-clock.**
    - The flayr exit rule (5 completed chunks × 3 members × `--session-limit=1800`) takes at least **7.5 h**.
    - A 30-site exemplar batch takes **15 to 45 h** (see the baseline).
  - Politeness applies per origin, so separate exemplar sites do not need to be serialized. N workers on distinct origins would divide the wall-clock by about N.
- `src/crawl/screenshot.ts:273-277` (lossless WebP `quality: 100`, PNG above 16,383 px). **Screenshot bytes** [severity: moderate] [category: io].
  - **Size.** 708 images across the 6 flayr members take 416 MB, a mean of **0.59 MB per image**.
  - **PNG fallback.** PNG is **10% of the images (72) but 39% of the bytes** (162.6 MB): a mean of 2.2 MB and a maximum of 12.6 MB at 1440×32,000.
  - **Lossy alternative.** Re-encoding 20 desktop WebPs as lossy WebP q=0.8 gave **0.29× the size (−71%)**. JPEG q=0.8 on the tall PNGs gave 1.28×, worse than PNG, so keep PNG there.
  - **Disk.** A 20k-state, 3-viewport crawl needs about 35 GB against 13 GB free. The queue's disk floor already stopped the 11-24 set (docs/runs README).
  - **Time is within budget:** 0.29 to 1.04 s per shot, 1.7 to 5.5% of crawl time (see minor).

### Minor (informational, baseline captured)

- `src/measure/leaves/connectivity.ts:48` and `src/measure/suggest.ts:89` (betweenness cadence). **The docs' cost claim holds** [severity: minor] [category: complexity].
  - **On the real flayr graphs:** 0.91 to 1.73 ms, which is **11.3 to 14.9 ns per (V·E_simple)**.
  - **On synthetic strongly-connected graphs** (6.1 simple edges per state, load1 2.8 to 3.6):

    | States | Time | ns per (V·E) |
    |---|---|---|
    | 1,000 | 0.10 s | 15.6 |
    | 2,000 | 0.45 s | 18.4 |
    | 5,000 | 3.38 s | 22.1 |
    | 10,000 | 15.9 s | 26.1 |
    | 20,000 | **68.0 s** | 28.0 |
  - The docs say about 65 s at 20,000 states. The per-(V·E) cost rises with V because of cache misses.
  - **Cadence total over a crawl:**
    - To 1k states: 23 passes, 0.9 CPU s.
    - To 5k: 38 passes, 21 s.
    - To 10k: 44 passes, 76 s.
    - To 20k: **51 passes, 331 CPU s, 4.8× the final pass**. The docs say about 6×.
  - That is about 0.1% of the crawl time. Each pass is synchronous and blocks the event loop for up to 68 s, under the 120 s `CRASH_HEARTBEAT_SEC`.
  - In practice, the string-length limit above stops the crawl first, at about 8.4k states, where a pass takes about 12 s.
- `ui/app/components/AppGraph.tsx:449` (dynamic `import("cytoscape")`, elkjs in a Web Worker). **Bundle size** [severity: minor] [category: bundle, lazy-loading]. This is done well.
  - cytoscape is **437 KB raw / 136 KB gzip**, and elkjs is **1,478 KB raw / 434 KB gzip**.
  - Both load only when the canvas is drawn. Neither is fetched on `/`, the states table or a too-large graph.
  - The graph route's initial JS is 604 KB raw / 185 KB gzip.
- Screenshot time (screenshot-capture) [severity: minor] [category: io]:
  - flayr: 0.29 to 0.31 s per shot on mobile, 0.32 to 0.51 s on tablet, 1.01 to 1.04 s on desktop. That is 1.7 to 5.5% of elapsed time.
  - App fixture: 0.15 to 0.17 s per shot, 1.4%.
- Audit seconds × 3 viewports (Epic 2 `a11y-engines-audits` is not built: `auditSec` is null in every run) [severity: minor] [category: io]. This is an estimate.
  - **Measured:** in-page axe-core 4.x, first run, plus about 110 ms to inject it per document. Times were the same at all three viewports.

    | DOM nodes | Time |
    |---|---|
    | 20 to 29 | 39 to 52 ms |
    | 579 | 182 to 208 ms |
    | 1,269 | 388 to 397 ms |
    | 9,013 | 1.78 to 1.81 s |
  - That is about 0.2 ms per DOM node.
  - **Estimate.** Two engines (axe plus IBM, assumed to cost the same) on pages of 600 to 1,300 nodes take about **0.6 to 1.0 s per state**. That adds 2 to 5% at 20 to 46 s per state.

---

## Recommended Changes

1. **(Major, before ship.)** Cap full mode below the measured serialization limit until persistence streams.
   - Set the `budget.hardMaxStates` default, and lower `MAX_HARD_MAX_STATES`, to **≤ 5,000**. At that size graph.json is 321 MB (59% of the limit) and the checkpoint is 196 MB at desktop density.
   - Document the limit in docs/graph-schema.md.
   - Justification: graph.json fails at 8,200 to 8,500 states and checkpoint.json at 13,600 to 13,750, both below the 20,000 default.
   - The follow-on fix is to stream graph.json and the checkpoint with a chunked writer (states, then edges), or to move the checkpoint to an append log.
2. **(Moderate.)** Make the checkpoint incremental.
   - Write a small head file (frontier, chunk, totals, hashes) every state, and append new states and edges to a log. Alternatively, rewrite the full graph only every k states (for example 25) or every T seconds, plus at session end.
   - This removes the O(N²) term: 52 min and 490 GB of writes to 5k states becomes about 5,000 × the head size.
   - Re-run R3 at 1,000 states, as the run doc already plans.
3. **(Moderate.)** Cache graph layout positions by `graphHash`, either server-side next to the run or in IndexedDB. A second visit then takes the 0.4 to 0.9 s non-layout part instead of 3.2 to 12.1 s.
   - Leaving inferred edges out of the ELK input, and drawing them anyway, would lower both the layout time and the effective 4,000-edge ceiling. That ceiling is about 380 states on flayr desktop.
4. **(Moderate.)** Validate the read caches with `stat` (ino, size, mtimeNs) before hashing. Hash only when the stat changes, and keep the sha256 as the content key.
   - This removes about 515 + 272 ms per states-table request at 5k states per member.
   - The home listing goes from about 5 ms per MB (9.3 to 13 s at 2.35 GB) to roughly constant per run.
   - Cache `summarizeRun` per stat key in the same way.
5. **(Moderate.)** Paginate or virtualize the states table, for example 200 rows per page. That cuts the HTML from 9 KB per row (44 MB at 5k) and the 57 DOM nodes per row, and with them the 15 s client load at ×33.
6. **(Moderate, Epic 2 planning.)** Give the run queue N workers keyed by origin, with the lock per target or per origin and not global. Measured crawls use about 0.05 cores, so the 15 to 45 h serial exemplar batch divides by N. The disk floor stays global.
7. **(Moderate.)** Use lossy WebP (q≈0.8) for screenshots up to 16,383 px: 0.29× the bytes, about −43% of total screenshot bytes. Keep PNG for tall pages, where JPEG is 1.28× larger.
   - Check the effect on mask verification and overlay legibility first. That check is outside the performance lane.

---

## Baseline Metrics

| # | Metric | Value | load1 | Source |
|---|---|---|---|---|
| B1 | checkpoint write (stringify + atomic write), by states | 38 ms @153 · 130 ms @500 · 252 ms @1k · 501 ms @2k · 1.23 s @5k · 2.35 s @8.2k · 3.2 s @13k | 4.5–11.6 | bench-checkpoint |
| B2 | checkpoint bytes per state (flayr desktop) | 39.3 KB (states 33.6 KB, edges 0.3 KB × 14/state, sigParts 1.3 KB) | — | bench-checkpoint |
| B3 | V8 string limit reached (desktop density) | graph.json (pretty) between 8,200 and 8,500 states · checkpoint.json between 13,600 and 13,750 | — | bench-checkpoint |
| B4 | checkpointSec / elapsedSec, 6 real flayr members | 0.0005–0.0058 (max chunk 0.0128 at load 45–58, run doc) | — | graph.json stats |
| B5 | Brandes betweenness | 0.9–1.7 ms @122–156 (11–15 ns·VE) · 0.10 s @1k · 0.45 s @2k · 3.38 s @5k · 15.9 s @10k · 68.0 s @20k | 2.8–3.6 | bench-betweenness |
| B6 | Betweenness cadence total | 0.9 s/23 passes @1k · 21 s/38 @5k · 76 s/44 @10k · 331 s/51 @20k | — | bench-betweenness |
| B7 | Graph view, layout / time to interactive | 2.74/3.24 s @153 (1,603 edges) · 7.72/8.44 s @488 (2,604) · 11.0/12.0 s @624 (3,764) | 3.5–4.7 | graph-view.mjs |
| B8 | Graph view, edges per state at which the cap hits | flayr desktop 10.5 drawn/state → cap at ~380 states | — | graph-view.mjs |
| B9 | Bundle | cytoscape 437 KB / 136 KB gz · elkjs 1,478 KB / 434 KB gz (both lazy) · graph route initial 604 KB / 185 KB gz | — | lane-ui2 build |
| B10 | States table, server (curl, warm) | 50–90 ms @122–156 · 0.54–0.74 s @1.2–1.6k · 2.2–2.9 s @4–5k | 2.6–2.9 | time-pages.sh |
| B11 | States table, browser load | 0.27–0.31 s @153 · 3.1 s @1,530 · 15.3–15.6 s @5,049 | 3.5 / 10.2 / 12.3–13.1 | states-client.mjs |
| B12 | States table, HTML | 1.38 MB @153 (42 KB gz) · 13.4 MB @1,530 · 44.3 MB @5,049 (1.07 MB gz); 57 DOM nodes/row | — | states-client.mjs |
| B13 | loadScores warm / of which read + sha256 | 15 ms / 7 ms @153 · 155 ms / 127 ms @1,530 · 680 ms / 515 ms @5,049 | 3.4–3.9 | bench-read |
| B14 | Home listing (listRuns) | 168–321 ms @3 runs / 33 MB · 9.3–13.0 s @12 runs / 2.35 GB (≈5 ms/MB) | 10.6–10.7 | bench-list |
| B15 | Flows page | 57–71 ms real · 2.8 s warm @×33 | 11.0–11.4 | time-pages.sh |
| B16 | measure (set) | 0.85 s @431 states · 5.6 s @4,310 · 33.6 s @14,223 | 2.7–3.0 | CLI wall |
| B17 | Screenshot time per shot / share of crawl | flayr 0.29–1.04 s, 1.7–5.5% · app fixture 0.15–0.17 s, 1.4% | 8–12 (fixture) | graph.json stats |
| B18 | Screenshot bytes | 0.59 MB/img mean; WebP 389 KB mean (n=636), PNG 2.2 MB mean, 12.6 MB max (n=72) | — | screens/ |
| B19 | Lossy re-encode (q=0.8) | WebP 0.29× (20 imgs, 11.0→3.2 MB); JPEG for tall PNG 1.28× (10 imgs) | — | reencode.mjs |
| B20 | Crawl CPU use (whole process tree) | exemplar fixture 0.048 cores (92.6 s wall, 4.4 CPU s); app fixture 0.058 cores (707 s, 41.3 CPU s) | 8–12 | cpu-tree.sh |
| B21 | Crawl seconds per state | exemplar fixture 10.0 (3000 ms politeness) · app fixture 11.8 (1000 ms) · flayr 11.7–30.4 (1000 ms) | 8–15 | graph.json stats |
| B22 | axe-core in-page, first run | 39–52 ms @20–29 nodes · 182–208 ms @579 · 388–397 ms @1,269 · 1.78–1.81 s @9,013; +~110 ms inject | 12.3–15.1 | axe-cost.mjs |

**Exemplar batch estimate (concern 7).**
- **Per state at ≥3000 ms politeness.** Start from flayr's 14.8 to 30.4 s per state and add 2 s for each action and replay per state (2.9 for mobile, 7.8 for desktop). That gives **20 to 46 s per state**. Audits (two engines, estimated) add 0.6 to 1.0 s, which is 2 to 5%.
- **Per site** (3 viewports, small budget of 30 states per member): 90 × 20 to 46 s = **30 to 69 min**. With a 1,800 s time limit per member instead, the cap is 1.5 h.
- **30 sites through the serial queue:** **15 to 35 h**, or up to **45 h** at the time cap. Audits add 0.3 to 1.7 h.
- The lower bound for tiny sites is the 3-page exemplar fixture: 92 s per 3-viewport site, so 46 min for 30 sites.
- With N parallel workers on distinct origins, divide by about N (B20).

**Run queue (concern 6).** Wall-clock is the sum of the chunk sessions.
- flayr needs 5 chunks × 3 members × 1,800 s = **7.5 h minimum**.
- The 11-24 run doc also logged a 13 min load wait before one cycle, and 2 to 12 min pauses inside four sessions.

---

## Summary

The UI and read paths behave well at the size of today's crawls, and the expensive parts are lazy or cached by content.
- On the real flayr set, the states table serves in 50 to 150 ms and the home listing in 0.17 to 0.32 s.
- The graph view is interactive in about 3.2 s, and cytoscape and elkjs (570 KB gzip) load only when drawn.
- Betweenness costs what the docs claim (68 s at 20k states, 331 CPU s of passes per 20k crawl).
- Screenshots take 1.7 to 5.5% of crawl time.

The weak point is persistence on long or endless crawls. Each checkpoint, and graph.json at every session end, serializes the whole graph into one string.
- The per-state rewrite costs 0.25 ms per state, so it is quadratic over a crawl: 52 min and about 490 GB of writes to 5k states. On a loaded host, it crosses the team's own 0.10 R3 threshold at about 700 states.
- **More importantly, the string hits V8's 536.9M-character limit at about 8.4k states for graph.json and about 13.7k for checkpoint.json, below the 20,000-state default ceiling that crawl-mode-full advertises.** Past those points, sessions throw at the end or wedge.

That one finding blocks ship. A one-constant cap (≤ 5,000) clears it without a redesign. The other read paths scale with file bytes: whole-file sha256 per request, uncached home-listing parses, and an unpaginated table of 9 KB per row. Together with the serial run queue (crawls use about 0.05 cores) and lossless screenshots (0.59 MB per image, about 35 GB for a 20k × 3 crawl against 13 GB free), they are moderate items for a follow-on epic.

## Verdict

**needs_revision**

One major finding must be fixed before ship: the full-mode state ceiling sits above the measured serialization limit. Either cap `hardMaxStates` at 5,000 or below, or stream the writes. The six moderate findings are documented above for a follow-on epic.

---

## Reproduction

All commands ran on dragon through the lane wrapper, with scratch at `/pantheon/scratch/ariadne/perf-audit/` (deleted after the audit).
`lane-env.sh ops` sets TMPDIR, ARIADNE_HOME and the sandbox HOME under `/pantheon`. `$PA` = `/pantheon/scratch/ariadne/perf-audit`,
`$L` = `/pantheon/scratch/ariadne/execute/lane-env.sh ops`, `$RM` = `/pantheon/code/worktrees/ariadne/lane-measure/runs`.

```sh
# 0. Inputs: copy one real 3-viewport set read-only (graph.json, checkpoint.json, robots.json; no screens), then measure it.
mkdir -p $PA/{scripts,out,runs/sets}
cp -r $RM/sets/flayr-signed-out-set-20261124T035351Z $PA/runs/sets/
for d in flayr-signed-out-desktop-20261124T035424Z flayr-signed-out-tablet-20261124T043952Z flayr-signed-out-mobile-20261124T050958Z; do
  mkdir -p $PA/runs/$d && cp $RM/$d/{graph.json,checkpoint.json,robots.json} $PA/runs/$d/; done
sed -i "s#$RM/#$PA/runs/#" $PA/runs/sets/flayr-signed-out-set-20261124T035351Z/set.json
# Synthetic sets x4, x10, x33 (read-path timing only)
node $PA/scripts/make-synth-set.mjs $PA/runs flayr-signed-out-set-20261124T035351Z flayr-signed-out-set-20261124T035354Z 4  20261124T000004Z
node $PA/scripts/make-synth-set.mjs $PA/runs flayr-signed-out-set-20261124T035351Z flayr-signed-out-set-20261124T035352Z 10 20261124T000010Z
node $PA/scripts/make-synth-set.mjs $PA/runs flayr-signed-out-set-20261124T035351Z flayr-signed-out-set-20261124T035353Z 33 20261124T000033Z
export ARIADNE_RUNS=$PA/runs
for s in flayr-signed-out-set-20261124T03535{1,2,3,4}Z; do $L node --max-old-space-size=16384 --import tsx src/cli.ts measure $s; done   # B16

# 1. Checkpoint / graph.json cost and limits (B1-B3)
$L node --max-old-space-size=16384 --import tsx $PA/scripts/bench-checkpoint.ts $RM/flayr-signed-out-desktop-20261124T035424Z/checkpoint.json $PA/out/cp 153 500 1000 2000 5000 10000 13000 14000 20000
$L node --max-old-space-size=16384 --import tsx $PA/scripts/bench-checkpoint.ts $RM/flayr-signed-out-desktop-20261124T035424Z/checkpoint.json $PA/out/cp 8200 8500 13600 13750

# 2. Betweenness and cadence (B5, B6)
$L node --max-old-space-size=8192 --import tsx $PA/scripts/bench-betweenness.ts $RM/flayr-signed-out-{desktop-20261124T035424Z,tablet-20261124T043952Z,mobile-20261124T050958Z}/graph.json -- 500 1000 2000 5000 10000 20000

# 3. UI: production standalone build of e2fd173 on 127.0.0.1:3417 (stopped by PID afterwards)
ARIADNE_RUNS=$PA/runs PORT=3417 HOSTNAME=127.0.0.1 NEXT_TELEMETRY_DISABLED=1 nohup $L node --max-old-space-size=16384 \
  /pantheon/code/worktrees/ariadne/lane-ui2/ui/.next/standalone/ui/server.js > $PA/out/ui-server.log 2>&1 & echo $! > $PA/out/ui-server.pid
$PA/scripts/time-pages.sh http://127.0.0.1:3417 5 /snapshots/flayr-signed-out-{desktop-20261124T035424Z,tablet-20261124T043952Z,mobile-20261124T050958Z}/states   # B10
$PA/scripts/time-pages.sh http://127.0.0.1:3417 3 /snapshots/flayr-signed-out-{desktop,tablet,mobile}-20261124T000010Z/states
$PA/scripts/time-pages.sh http://127.0.0.1:3417 2 /snapshots/flayr-signed-out-{desktop,mobile}-20261124T000033Z/states
$PA/scripts/time-pages.sh http://127.0.0.1:3417 3 / /sets/flayr-signed-out-set-20261124T035351Z/flows /sets/flayr-signed-out-set-20261124T035353Z/flows   # B15
curl -s --compressed -o /dev/null -w '%{time_total} %{size_download}\n' http://127.0.0.1:3417/snapshots/flayr-signed-out-desktop-20261124T000033Z/states
$L node $PA/scripts/states-client.mjs http://127.0.0.1:3417 3 flayr-signed-out-desktop-20261124T{035424Z,000010Z,000033Z}   # B11, B12
$L node $PA/scripts/graph-view.mjs http://127.0.0.1:3417 3 flayr-signed-out-desktop-20261124T035424Z flayr-signed-out-mobile-20261124T000004Z   # B7
$L node $PA/scripts/graph-view.mjs http://127.0.0.1:3417 2 flayr-signed-out-tablet-20261124T000004Z flayr-signed-out-desktop-20261124T000004Z   # B7, B8
# Bundle (B9): chunks containing the libraries, raw and gzip -9
cd /pantheon/code/worktrees/ariadne/lane-ui2/ui/.next/static && grep -rlE 'cytoscape|org.eclipse.elk' --include='*.js' . | while read f; do echo "$f $(stat -c %s $f) $(gzip -9c $f | wc -c)"; done
kill "$(cat $PA/out/ui-server.pid)"

# 4. Read library directly (B13, B14)
$L node --max-old-space-size=16384 --import tsx $PA/scripts/bench-read.ts $PA/runs flayr-signed-out-set-20261124T035351Z flayr-signed-out-desktop-20261124T035424Z flayr-signed-out-mobile-20261124T050958Z   # also ...035352Z / 000010Z and ...035353Z / 000033Z
$L node --import tsx $PA/scripts/bench-list.ts $PA/runs-x1 5    # runs-x1 = only the 3 real members + set
$L node --max-old-space-size=16384 --import tsx $PA/scripts/bench-list.ts $PA/runs 3

# 5. Fixture crawls (B17, B20, B21) and axe (B22); fixtures on 127.0.0.1, stopped by PID afterwards
nohup $L node --import tsx $PA/scripts/run-fixtures.mts $PA/out/fixture-urls.json > $PA/out/fixtures.log 2>&1 & echo $! > $PA/out/fixtures.pid
export ARIADNE_RUNS=$PA/fxruns ARIADNE_LOCK=$PA/out/crawl.lock
$PA/scripts/cpu-tree.sh $PA/out/cpu-exemplar.txt $L node --import tsx src/cli.ts crawl --config $PA/cfg/exemplar.json --viewports desktop,tablet,mobile
$PA/scripts/cpu-tree.sh $PA/out/cpu-appfixture.txt $L node --import tsx src/cli.ts crawl --config $PA/cfg/fixture.json --viewports desktop,tablet,mobile
$L node $PA/scripts/axe-cost.mjs <exemplar>/ <exemplar>/docs <fixture>/ http://127.0.0.1:3417/ http://127.0.0.1:3417/snapshots/flayr-signed-out-desktop-20261124T035424Z/states/f824aca9a40c1a1e http://127.0.0.1:3417/snapshots/flayr-signed-out-desktop-20261124T035424Z/states
kill "$(cat $PA/out/fixtures.pid)"

# 6. Screenshots (B18, B19): sizes by format, and a lossy re-encode of real images (read-only)
find $RM/flayr-signed-out-*/screens -name '*.png'  -printf '%s\n' | awk '{s+=$1;n++} END{print n, s/n/1024 " KB"}'
find $RM/flayr-signed-out-*/screens -name '*.webp' -printf '%s\n' | awk '{s+=$1;n++} END{print n, s/n/1024 " KB"}'
D=$RM/flayr-signed-out-desktop-20261124T035424Z/screens
$L node $PA/scripts/reencode.mjs $(ls $D/*.webp | head -20); $L node $PA/scripts/reencode.mjs $(ls $D/*.png | head -10)
```

Crawl configs, with `startUrl` set to the fixture URLs that `run-fixtures.mts` printed:
- `cfg/exemplar.json`: target exemplar-fixture, budget maxStates 30, maxDepth 5, timeLimitSec 1800, perRouteCap 6, maxActionsPerState 60. Politeness actionDelayMs **3000**, settleTimeoutMs 5000, maxLoadAvg 0. robots on, screenshots on.
- `cfg/fixture.json`: the same, with target app-fixture, maxStates **25**, timeLimitSec **300** and actionDelayMs **1000**.

### Scripts

<details><summary><code>bench-checkpoint.ts</code></summary>

```ts
// Checkpoint write cost vs state count. Replicates the states/edges/sigParts of a real flayr
// checkpoint to N states and times exactly what Crawler.checkpoint() does:
// JSON.stringify(cp) + writePrivateAtomic(<dir>/checkpoint.json). Also times graph.json's pretty
// stringify (writeGraphJson) once per N. Usage: node --import tsx bench-checkpoint.ts <checkpoint.json> <outDir> N...
import { readFileSync, rmSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { writePrivateAtomic } from '/pantheon/code/worktrees/ariadne/lane-ops/src/paths.ts';

const [src, outDir, ...ns] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const base = JSON.parse(readFileSync(src, 'utf8'));
const g0 = base.graph;
const V0 = g0.states.length;
const sigKeys = Object.keys(base.sigParts ?? {});
function build(n: number) {
  const states: any[] = [], edges: any[] = [];
  const sig: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) {
    const k = Math.floor(i / V0), s = g0.states[i % V0];
    const id = k === 0 ? s.id : `${s.id}-${k}`;
    states.push({ ...s, id, parent: s.parent && k ? `${s.parent}-${k}` : s.parent });
  }
  const eReps = Math.ceil(n / V0);
  for (let k = 0; k < eReps; k++) for (const e of g0.edges) {
    if (edges.length >= Math.round((g0.edges.length / V0) * n)) break;
    edges.push(k === 0 ? e : { ...e, from: `${e.from}-${k}`, to: e.to ? `${e.to}-${k}` : e.to });
  }
  for (let i = 0; i < Math.round((sigKeys.length / V0) * n); i++) {
    const key = sigKeys[i % sigKeys.length];
    sig[i < sigKeys.length ? key : `${key}-${Math.floor(i / sigKeys.length)}`] = base.sigParts[key];
  }
  return { ...base, graph: { ...g0, states, edges }, sigParts: sig, totals: { states: n, timeSec: 0 } };
}
const reps = (n: number) => (n <= 2000 ? 5 : n <= 10000 ? 3 : 2);
console.log(JSON.stringify({ src, V0, E0: g0.edges.length, node: process.version }));
for (const nStr of ns) {
  const n = Number(nStr);
  const cp = build(n);
  const times: number[] = [], strMs: number[] = [];
  let bytes = 0, err: string | null = null;
  for (let r = 0; r < reps(n); r++) {
    try {
      const t0 = performance.now();
      const s = JSON.stringify(cp);
      const t1 = performance.now();
      writePrivateAtomic(join(outDir, 'checkpoint.json'), s);
      const t2 = performance.now();
      times.push(t2 - t0); strMs.push(t1 - t0); bytes = statSync(join(outDir, 'checkpoint.json')).size;
    } catch (e) { err = String((e as Error).message); break; }
  }
  let prettyErr: string | null = null, prettyBytes = 0, prettyMs = 0;
  try { const t0 = performance.now(); const p = JSON.stringify(cp.graph, null, 2); prettyMs = performance.now() - t0; prettyBytes = p.length; } catch (e) { prettyErr = String((e as Error).message); }
  const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
  console.log(JSON.stringify({ n, edges: cp.graph.edges.length, bytes, writeMsMedian: med(times), writeMsAll: times.map((t) => +t.toFixed(1)), stringifyMsMedian: med(strMs), err, graphJsonPrettyBytes: prettyBytes, graphJsonPrettyMs: +prettyMs.toFixed(1), prettyErr, rssMB: Math.round(process.memoryUsage().rss / 1e6), load1: loadavg()[0].toFixed(2) }));
}
rmSync(join(outDir, 'checkpoint.json'), { force: true });
```

</details>

<details><summary><code>bench-betweenness.ts</code></summary>

```ts
// Brandes betweenness (the suggester's betweenness-entry pass) vs graph size, and the cadence's
// cumulative cost over a crawl. Part 1: the real flayr graphs (traversable simple view). Part 2:
// synthetic graphs of V states with the real graphs' out-degree distribution, half the out-edges
// kept inside a 150-state "copy" of the app and half to random states, so the graph is one strongly
// connected component like a nav-heavy app (every BFS reaches every state: the O(V*E) worst case).
// Usage: node --import tsx bench-betweenness.ts <graph.json>... -- V...
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { betweenness } from '/pantheon/code/worktrees/ariadne/lane-ops/src/measure/leaves/connectivity.ts';
import { buildTraversableGraph, simpleView, type SimpleGraph } from '/pantheon/code/worktrees/ariadne/lane-ops/src/measure/graph.ts';
import { betweennessInterval } from '/pantheon/code/worktrees/ariadne/lane-ops/src/measure/suggest.ts';

const argv = process.argv.slice(2);
const sep = argv.indexOf('--');
const files = argv.slice(0, sep), sizes = argv.slice(sep + 1).map(Number);
const degs: number[] = [];
const time = (g: SimpleGraph) => { const t0 = performance.now(); betweenness(g); return performance.now() - t0; };
const edgesOf = (g: SimpleGraph) => g.out.reduce((a, o) => a + o.length, 0);
for (const f of files) {
  const j = JSON.parse(readFileSync(f, 'utf8'));
  const graph = j.graph ?? j;
  const g = simpleView(buildTraversableGraph(graph));
  const E = edgesOf(g);
  g.out.forEach((o) => degs.push(o.length));
  const ts = [time(g), time(g), time(g), time(g), time(g)].sort((a, b) => a - b);
  console.log(JSON.stringify({ file: f.split('/').slice(-2, -1)[0], V: g.n, Esimple: E, msMedian: +ts[2].toFixed(2), nsPerVE: +((ts[2] * 1e6) / (g.n * E)).toFixed(1), load1: loadavg()[0].toFixed(2) }));
}
// deterministic PRNG
let seed = 42; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function synth(V: number): SimpleGraph {
  const out: number[][] = [], inn: number[][] = Array.from({ length: V }, () => []);
  for (let v = 0; v < V; v++) {
    const d = degs[v % degs.length];
    const s = new Set<number>();
    const blk = Math.floor(v / 150) * 150;
    for (let i = 0; i < d; i++) {
      const w = i % 2 === 0 ? blk + Math.floor(rnd() * Math.min(150, V - blk)) : Math.floor(rnd() * V);
      if (w !== v) s.add(w);
    }
    if (v + 1 < V) s.add(v + 1); else s.add(0); // a ring: strongly connected
    out.push([...s]); for (const w of s) inn[w].push(v);
  }
  return { n: V, out, in: inn };
}
const fits: { V: number; E: number; ms: number }[] = [];
for (const V of sizes) {
  const g = synth(V); const E = edgesOf(g);
  const reps = V <= 2000 ? 3 : 1;
  const ts: number[] = []; for (let r = 0; r < reps; r++) ts.push(time(g));
  ts.sort((a, b) => a - b); const ms = ts[Math.floor(ts.length / 2)];
  fits.push({ V, E, ms });
  console.log(JSON.stringify({ synthV: V, Esimple: E, EperV: +(E / V).toFixed(2), msAll: ts.map((t) => +t.toFixed(0)), nsPerVE: +((ms * 1e6) / (V * E)).toFixed(1), load1: loadavg()[0].toFixed(2) }));
}
// Cadence: passes over a crawl growing one state at a time to Vmax, each pass costing c*V*E(V),
// E(V) = V * meanDegree. Reported with the ns/(V*E) of the largest synthetic run.
const meanDeg = degs.reduce((a, b) => a + b, 0) / degs.length + 1;
const last = fits[fits.length - 1];
const c = (last.ms * 1e6) / (last.V * last.E);
for (const Vmax of [1000, 5000, 10000, 20000]) {
  let since = 0, passes = 0, totalNs = 0, maxPassS = 0;
  for (let V = 1; V <= Vmax; V++) {
    since++;
    if (since >= betweennessInterval(25, V)) { since = 0; passes++; const ns = c * V * V * meanDeg; totalNs += ns; maxPassS = Math.max(maxPassS, ns / 1e9); }
  }
  console.log(JSON.stringify({ cadenceVmax: Vmax, passes, totalCpuS: +(totalNs / 1e9).toFixed(1), finalPassS: +(c * Vmax * Vmax * meanDeg / 1e9).toFixed(1), maxPassS: +maxPassS.toFixed(1), nsPerVE: +c.toFixed(1), meanDegSimple: +meanDeg.toFixed(2) }));
}
```

</details>

<details><summary><code>make-synth-set.mjs</code></summary>

```js
// Builds a synthetic crawl set K times the size of a real one, for read-path timing only.
// Each member's graph.json is copied K times (new 16-hex state ids, routes prefixed /c<k>), every
// edge remapped inside its copy, and 1 in 8 traversable edges re-pointed at the same state in the
// next copy, so the copies form one connected app. Usage:
//   node make-synth-set.mjs <runsRoot> <srcSetId> <newSetId> <K> <newSuffixTs>
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [root, srcSet, newSet, Kstr, ts] = process.argv.slice(2);
const K = Number(Kstr);
const set = JSON.parse(readFileSync(join(root, 'sets', srcSet, 'set.json'), 'utf8'));
const nid = (id, k) => (k === 0 ? id : createHash('sha256').update(`${id}:${k}`).digest('hex').slice(0, 16));
const out = { ...set, id: newSet, members: [] };
for (const m of set.members) {
  const g = JSON.parse(readFileSync(join(root, m.snapshotId, 'graph.json'), 'utf8'));
  const newId = m.snapshotId.replace(/\d{8}T\d{6}Z$/, ts);
  const states = [], edges = [];
  for (let k = 0; k < K; k++) {
    for (const s of g.states) {
      const pre = k === 0 ? '' : `/c${k}`;
      states.push({ ...s, id: nid(s.id, k), parent: s.parent && nid(s.parent, k), route: pre + s.route, url: s.url.replace(/^(https?:\/\/[^/]+)/, `$1${pre}`), screenshot: null });
    }
    let i = 0;
    for (const e of g.edges) {
      const cross = e.to && (i++ % 8 === 7);
      edges.push({ ...e, from: nid(e.from, k), to: e.to && nid(e.to, cross ? (k + 1) % K : k) });
    }
  }
  const snap = { ...g.snapshot, id: newId, crawlSet: newSet };
  mkdirSync(join(root, newId), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, newId, 'graph.json'), JSON.stringify({ snapshot: snap, states, edges }, null, 2), { mode: 0o600 });
  out.members.push({ ...m, snapshotId: newId, runDir: join(root, newId) });
  console.log(newId, states.length, 'states', edges.length, 'edges');
}
mkdirSync(join(root, 'sets', newSet), { recursive: true, mode: 0o700 });
writeFileSync(join(root, 'sets', newSet, 'set.json'), JSON.stringify(out, null, 2), { mode: 0o600 });
```

</details>

<details><summary><code>bench-read.ts</code></summary>

```ts
// The read library's per-request work for the states table (loadScores + leafQuantiles), cold
// (first call in the process) and warm (cached parse/score; bytes still read and hashed), split
// into the raw read+sha256 of the files and the rest. Usage: node --import tsx bench-read.ts <runsRoot> <setId> <snapshotId>...
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { createReadApi } from '/pantheon/code/worktrees/ariadne/lane-ops/src/read/index.ts';
const [root, setId, ...ids] = process.argv.slice(2);
const api = createReadApi({ runsRoot: root, home: process.env.ARIADNE_HOME!, curvesRepo: null } as any);
const t = (f: () => unknown) => { const t0 = performance.now(); f(); return +(performance.now() - t0).toFixed(1); };
for (const id of ids) {
  const g = (api as any).loadGraph ? null : null;
  const cls = JSON.parse(readFileSync(join(root, id, 'graph.json'), 'utf8')).snapshot.viewport.class;
  const cold = t(() => api.loadScores(id));
  const warm = [t(() => api.loadScores(id)), t(() => api.loadScores(id)), t(() => api.loadScores(id))];
  const qCold = t(() => api.leafQuantiles(setId, { viewportClass: cls, scope: 'page' }));
  const qWarm = [t(() => api.leafQuantiles(setId, { viewportClass: cls, scope: 'page' })), t(() => api.leafQuantiles(setId, { viewportClass: cls, scope: 'page' }))];
  const hashMs = t(() => { for (const f of ['scores.json', 'graph.json']) createHash('sha256').update(readFileSync(join(root, id, f))).digest('hex'); });
  console.log(JSON.stringify({ id, cls, loadScoresColdMs: cold, loadScoresWarmMs: warm, quantilesColdMs: qCold, quantilesWarmMs: qWarm, readPlusSha256ScoresAndGraphMs: hashMs, rssMB: Math.round(process.memoryUsage().rss / 1e6), load1: loadavg()[0].toFixed(2) }));
}
```

</details>

<details><summary><code>bench-list.ts</code></summary>

```ts
// listRuns() (the home page's crawl-set listing, src/read/sets.ts) timed over a runs root: it reads
// and parses every run's graph.json and reads and hashes every scores.json on each call.
// Usage: node --import tsx bench-list.ts <runsRoot> [reps]
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { createReadApi } from '/pantheon/code/worktrees/ariadne/lane-ops/src/read/index.ts';
const [root, repsStr = '3'] = process.argv.slice(2);
let bytes = 0, runs = 0;
for (const d of readdirSync(root)) { if (d === 'sets') continue; runs++; for (const f of ['graph.json', 'scores.json']) { try { bytes += statSync(join(root, d, f)).size; } catch {} } }
const api = createReadApi({ runsRoot: root, home: process.env.ARIADNE_HOME!, curvesRepo: null } as any);
const ts: number[] = [];
for (let i = 0; i < Number(repsStr); i++) { const t0 = performance.now(); api.listRuns(); ts.push(Math.round(performance.now() - t0)); }
console.log(JSON.stringify({ root, runs, graphPlusScoresMB: Math.round(bytes / 1e6), listRunsMs: ts, msPerMB: +(ts[ts.length - 1] / (bytes / 1e6)).toFixed(2), load1: loadavg()[0].toFixed(2) }));
```

</details>

<details><summary><code>time-pages.sh</code></summary>

```sh
#!/usr/bin/env bash
# time-pages.sh <base-url> <reps> <path>...   one cold + <reps> warm GETs per path; prints ms, bytes, load
base="$1"; reps="$2"; shift 2
for p in "$@"; do
  for i in $(seq 0 "$reps"); do
    r=$(curl -s -o /dev/null -w '%{http_code} %{time_starttransfer} %{time_total} %{size_download}' "$base$p")
    echo "$p run=$i $r load1=$(cut -d' ' -f1 /proc/loadavg)"
  done
done
```

</details>

<details><summary><code>states-client.mjs</code></summary>

```js
// Client timing of /snapshots/<id>/states: a fresh Chromium context per load; navigation timing
// (responseEnd, DOMContentLoaded, load), rows rendered, total main-thread long-task ms, JS heap.
// Usage: node states-client.mjs <base> <loads> <id>...
import { chromium } from '/pantheon/code/worktrees/ariadne/lane-ops/node_modules/playwright/index.mjs';
import { loadavg } from 'node:os';
const [base, loadsStr, ...ids] = process.argv.slice(2);
const browser = await chromium.launch();
for (const id of ids) for (let i = 0; i < Number(loadsStr); i++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__lt = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt += e.duration; }).observe({ type: 'longtask', buffered: true }); });
  await page.goto(`${base}/snapshots/${id}/states`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForTimeout(1000);
  const r = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: Math.round(n.responseStart), responseEnd: Math.round(n.responseEnd), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), htmlKB: Math.round(n.decodedBodySize / 1024), transferKB: Math.round(n.transferSize / 1024), rows: document.querySelectorAll('tbody tr').length, longTaskMs: Math.round(window.__lt), heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6), domNodes: document.getElementsByTagName('*').length }; });
  console.log(JSON.stringify({ id, load: i + 1, ...r, load1: loadavg()[0].toFixed(2) }));
  await ctx.close();
}
await browser.close();
```

</details>

<details><summary><code>graph-view.mjs</code></summary>

```js
// Client timing of /graph/<id> (ui-graph-view) on the production standalone build: a fresh
// headless Chromium context per load at 1440x900; waits until the canvas phase is ready (or not
// drawn), then reads data-layout-ms / data-interactive-ms (AppGraph), DOMContentLoaded, JS heap,
// and the bytes of the cytoscape and elkjs chunks fetched. Usage: node graph-view.mjs <base> <loads> <id>...
import { chromium } from '/pantheon/code/worktrees/ariadne/lane-ops/node_modules/playwright/index.mjs';
import { loadavg } from 'node:os';
const [base, loadsStr, ...ids] = process.argv.slice(2);
const browser = await chromium.launch();
for (const id of ids) {
  for (let i = 0; i < Number(loadsStr); i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const js = [];
    page.on('response', async (r) => { if (r.url().endsWith('.js')) { try { js.push({ u: r.url().split('/').pop(), b: (await r.body()).length }); } catch {} } });
    const t0 = Date.now();
    await page.goto(`${base}/graph/${id}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    const canvas = page.locator('[data-graph-canvas]');
    let phase = null;
    for (let k = 0; k < 900; k++) {
      phase = await canvas.getAttribute('data-layout').catch(() => null);
      if (phase && phase !== 'layout' && phase !== 'loading' && phase !== 'idle') break;
      await page.waitForTimeout(100);
    }
    const a = await canvas.evaluate((el) => ({ layoutMs: el.dataset.layoutMs, interactiveMs: el.dataset.interactiveMs, nodes: el.dataset.stateNodes, routes: el.dataset.routeNodes, edges: el.dataset.edges }));
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: Math.round(n.domContentLoadedEventEnd), heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null }; });
    const status = (await page.locator('[data-graph-status]').innerText().catch(() => '')).slice(0, 160);
    const big = js.filter((x) => x.b > 100000).map((x) => `${x.u}:${x.b}`);
    console.log(JSON.stringify({ id, load: i + 1, phase, ...a, ...nav, wallMs: Date.now() - t0, bigJs: big, status, load1: loadavg()[0].toFixed(2) }));
    await ctx.close();
  }
}
await browser.close();
```

</details>

<details><summary><code>run-fixtures.mts</code></summary>

```ts
// Starts the repo's fixture apps (test/fixtures) on 127.0.0.1 and keeps them up until SIGTERM.
// Writes their URLs to <out>. Usage: node --import tsx run-fixtures.ts <out.json>
import { writeFileSync } from 'node:fs';
import { startExemplarSite } from '/pantheon/code/worktrees/ariadne/lane-ops/test/fixtures/exemplar-site.ts';
import { startFixture } from '/pantheon/code/worktrees/ariadne/lane-ops/test/fixtures/server.ts';
const ex = await startExemplarSite();
const fx = await startFixture();
writeFileSync(process.argv[2], JSON.stringify({ exemplar: ex.url, fixture: fx.url }));
const stop = async () => { await ex.close(); await fx.close(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
```

</details>

<details><summary><code>cpu-tree.sh</code></summary>

```sh
#!/usr/bin/env bash
# cpu-tree.sh <out> <cmd...>: runs cmd, samples the CPU seconds of its whole process tree every 1 s
# (max seen per pid, utime+stime from /proc), and writes wall, total CPU seconds and mean cores used.
out="$1"; shift
"$@" & root=$!
declare -A best
t0=$(date +%s%N); tick=$(getconf CLK_TCK)
desc() { local p=$1; echo $p; for c in $(cat /proc/$p/task/*/children 2>/dev/null); do desc $c; done; }
while kill -0 $root 2>/dev/null; do
  for p in $(desc $root); do
    s=$(awk '{print $14+$15}' /proc/$p/stat 2>/dev/null) || continue
    [ -n "$s" ] && [ "${best[$p]:-0}" -lt "$s" ] && best[$p]=$s
  done
  sleep 1
done
wait $root; rc=$?
t1=$(date +%s%N); tot=0; for p in "${!best[@]}"; do tot=$((tot+best[$p])); done
wall=$(( (t1-t0)/1000000 )); cpu_ms=$(( tot*1000/tick ))
echo "rc=$rc wall_ms=$wall cpu_ms=$cpu_ms procs=${#best[@]} mean_cores=$(awk -v c=$cpu_ms -v w=$wall 'BEGIN{printf "%.3f", c/w}') load=$(cut -d' ' -f1-3 /proc/loadavg)" | tee "$out"
```

</details>

<details><summary><code>axe-cost.mjs</code></summary>

```js
// In-page axe-core cost per page per viewport (the Epic 2 a11y audit is not built yet: this is the
// per-state estimate for "audit seconds x 3 viewports"). Injects ui/node_modules/axe-core/axe.min.js
// and times axe.run(document) inside the page, 3 runs per page per viewport (first run separately).
// Usage: node axe-cost.mjs <url>...
import { chromium } from '/pantheon/code/worktrees/ariadne/lane-ops/node_modules/playwright/index.mjs';
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
const axe = readFileSync('/pantheon/code/worktrees/ariadne/lane-ops/ui/node_modules/axe-core/axe.min.js', 'utf8');
const vps = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024, isMobile: true, hasTouch: true }, mobile: { width: 390, height: 844, isMobile: true, hasTouch: true } };
const browser = await chromium.launch();
for (const url of process.argv.slice(2)) for (const [vp, o] of Object.entries(vps)) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, isMobile: !!o.isMobile, hasTouch: !!o.hasTouch, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForTimeout(500);
  const tInject = Date.now(); await page.addScriptTag({ content: axe }); const injectMs = Date.now() - tInject;
  const runs = [];
  for (let i = 0; i < 4; i++) runs.push(await page.evaluate(async () => { const t0 = performance.now(); const r = await window.axe.run(document); return { ms: Math.round(performance.now() - t0), violations: r.violations.length }; }));
  const dom = await page.evaluate(() => document.getElementsByTagName('*').length);
  console.log(JSON.stringify({ url: url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ''), vp, domNodes: dom, injectMs, firstMs: runs[0].ms, warmMs: runs.slice(1).map((r) => r.ms), load1: loadavg()[0].toFixed(2) }));
  await ctx.close();
}
await browser.close();
```

</details>

<details><summary><code>reencode.mjs</code></summary>

```js
// Size of the crawl's screenshots re-encoded lossy, in headless Chromium (canvas.toBlob): WebP q=0.8
// for images up to 16,383 px, JPEG q=0.8 for taller ones (the PNG fallback). Reads images only.
// Usage: node reencode.mjs <image>...
import { chromium } from '/pantheon/code/worktrees/ariadne/lane-ops/node_modules/playwright/index.mjs';
import { readFileSync } from 'node:fs';
const browser = await chromium.launch();
const page = await browser.newPage();
let inB = 0, outB = 0; const rows = [];
for (const f of process.argv.slice(2)) {
  const b64 = readFileSync(f).toString('base64'); const type = f.endsWith('.png') ? 'image/png' : 'image/webp';
  const r = await page.evaluate(async ({ b64, type }) => {
    const img = new Image(); img.src = `data:${type};base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
    const fmt = c.height > 16383 ? 'image/jpeg' : 'image/webp';
    const blob = await new Promise((res) => c.toBlob(res, fmt, 0.8));
    return { w: c.width, h: c.height, fmt, out: blob.size };
  }, { b64, type });
  const sz = readFileSync(f).length; inB += sz; outB += r.out; rows.push({ f: f.split('/').pop(), in: sz, ...r });
}
console.log(JSON.stringify({ images: rows.length, inMB: +(inB / 1e6).toFixed(1), outMB: +(outB / 1e6).toFixed(1), ratio: +(outB / inB).toFixed(3) }));
for (const r of rows.slice(0, 6)) console.log(JSON.stringify(r));
await browser.close();
```

</details>
