# scripts/perf: the performance audit's instruments

These twelve scripts are the ones the Epic 1 performance audit used
(`.pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md`, sources at lines 294-704,
commands at lines 234-288). The audit deleted its scratch folder, so the report's text was the only copy.
They are restored here word for word, with two kinds of edit and no others (story `perf-scripts-restore`):

- **Paths.** Imports and files that named the audit's `lane-ops` worktree now resolve from this
  repository: `../../src/...` and `../../test/...` for the TypeScript imports, the bare specifier
  `playwright` (the root package) for the browser scripts, and
  `new URL('../../ui/node_modules/axe-core/axe.min.js', import.meta.url)` in `axe-cost.mjs`. Every
  input and output path was already an argument; no script holds a scratch path.
- **`--states N` on `make-synth-set.mjs`.** K copies of a 153-, 156- or 122-state member cannot make
  exactly 5,000 states, so `--states N` may take the place of `<K>`: each member gets
  K = ceil(N / its states) copies, then the first N states in copy order are kept (whole copies, then the
  head of the last copy in the member's own state order). An edge with an endpoint outside those N is
  dropped and a parent outside them becomes null, so every edge endpoint and parent names a kept state.
  Without the option the script writes what the audit's wrote (checked byte for byte at K = 4).

Each script differs from the audit's text only on these lines: 0 changed lines in `time-pages.sh` and
`cpu-tree.sh`; 2 in `states-client.mjs`, `graph-view.mjs`, `reencode.mjs`, `bench-read.ts`,
`bench-list.ts` and `bench-checkpoint.ts`; 4 in `axe-cost.mjs` and `run-fixtures.mts`; 6 in
`bench-betweenness.ts` (three imports); 20 in `make-synth-set.mjs` (the option, its usage lines and the
per-member K). One quirk is kept as written: `states-client.mjs` spreads the page figures after
`load: i + 1`, so its `load` field is the page's loadEventEnd in ms, not the load number. Since then
`reencode.mjs` has gained one option, `--out <dir>` (story perf-lossy-webp-check), which writes the
re-encoded images.

Nothing here asserts a timing. Timings are printed with the 1-minute load average beside them and are
re-measured, never compared with the audit's (planner decision 13). Budgets, the A/B harness and the
baseline document belong to `perf-baseline-budgets` (contract C11).

## The scripts and the audit rows they produce

| Script | Rows | Arguments | Writes |
|---|---|---|---|
| `bench-checkpoint.ts` | B1, B2, B3 | `<checkpoint.json> <outDir> N...` | `<outDir>/checkpoint.json` (removed at the end) |
| `bench-betweenness.ts` | B5, B6 | `<graph.json>... -- V...` | stdout only |
| `make-synth-set.mjs` | inputs of B7, B10 to B14 and B16 | `<runsRoot> <srcSetId> <newSetId> <K \| --states N> <newSuffixTs>` | new members and `sets/<newSetId>` under `<runsRoot>` |
| `bench-read.ts` | B13 | `<runsRoot> <setId> <snapshotId>...` | stdout only |
| `bench-list.ts` | B14 | `<runsRoot> [reps]` | stdout only |
| `time-pages.sh` | B10, B15 | `<base-url> <reps> <path>...` | stdout only |
| `states-client.mjs` | B11, B12 | `<base-url> <loads> <snapshotId>...` | stdout only (Chromium temp files under TMPDIR) |
| `graph-view.mjs` | B7, B8 (and the chunk bytes beside B9) | `<base-url> <loads> <snapshotId>...` | stdout only |
| `run-fixtures.mts` | fixture apps for B17, B20, B21, B22 | `<out.json>` | `<out.json>`; serves until SIGTERM |
| `cpu-tree.sh` | B20 (its crawl's graph.json stats give B17, B21) | `<out> <cmd...>` | `<out>` |
| `axe-cost.mjs` | B22 | `<url>...` | stdout only |
| `reencode.mjs` | B19 | `[--out <dir>] <image>...` | stdout; with `--out`, the re-encoded images in `<dir>` (never in place) |

Scripts added after the audit (not audit rows):

| Script | Story | Arguments | Writes |
|---|---|---|---|
| `ab.mjs`, `cdp-profile.mjs`, `task-measure.mjs` | `perf-baseline-budgets` | see `docs/ui-quality/perf-baseline.md` sections 4 to 6 | stdout and the output folder named there |
| `wait-measure.mjs` | `drift-skeletons-error` | `--state <instance>/state.json --out <dir under /pantheon/scratch> [--loads 10] [--warmup 2] [--views id,id] [--size desktop]` | `<out>/wait-measure.json` and `<out>/wait-measure.md`; prints the table |

`wait-measure.mjs` measures the warm wait of each route view of the manifest (the view's `loaded` page
state, ten loads after two warm-up loads) on a look or perf sandbox instance that runs the deny-all stub
and serves the fixture seed. A view whose fastest load is over 1000 ms has a real wait and may get a
static skeleton; the rule is printed as a verdict, nothing asserts it. Run it with
`node --import tsx scripts/perf/wait-measure.mjs ...` through `scripts/env.sh`.

Rows no script produces: B4 (checkpointSec / elapsedSec, read from graph.json stats), **B9 (a build
figure: chunk sizes from `ui/.next/static`, gzip -9)**, B16 (wall time of `ariadne measure`), B17 and B21
(read from the crawled graph.json stats), B18 (sizes listed from a run's `screens/`).

| Row | Metric | Source |
|---|---|---|
| B1 | checkpoint write cost by states | bench-checkpoint.ts |
| B2 | checkpoint bytes per state | bench-checkpoint.ts |
| B3 | V8 string limit (pretty graph.json, checkpoint.json) | bench-checkpoint.ts |
| B4 | checkpointSec / elapsedSec | graph.json stats (no script) |
| B5 | Brandes betweenness | bench-betweenness.ts |
| B6 | betweenness cadence total | bench-betweenness.ts |
| B7 | graph view layout / interactive | graph-view.mjs |
| B8 | drawn edges per state, cap | graph-view.mjs |
| B9 | bundle | build output (no script) |
| B10 | states table, server | time-pages.sh |
| B11 | states table, browser load | states-client.mjs |
| B12 | states table HTML, DOM nodes per row | states-client.mjs (gzip bytes: `curl --compressed`) |
| B13 | loadScores warm, read + sha256 | bench-read.ts |
| B14 | home listing (listRuns) | bench-list.ts |
| B15 | flows page | time-pages.sh |
| B16 | measure (set) | CLI wall (no script) |
| B17 | screenshot time and share | graph.json stats of the cpu-tree.sh crawl |
| B18 | screenshot bytes | listing of `screens/` (no script) |
| B19 | lossy re-encode | reencode.mjs |
| B20 | crawl CPU use | cpu-tree.sh |
| B21 | crawl seconds per state | graph.json stats of the cpu-tree.sh crawl |
| B22 | axe-core in-page cost | axe-cost.mjs |

## How to run them

Every script runs through `scripts/env.sh` (from a lane, through the lane wrapper, which calls it), with
a scratch root `S` under `/pantheon/scratch/ariadne/` as the home of every input and output. Point
`TMPDIR`, `ARIADNE_HOME` and `HOME` into `S` too, so a run creates files only under `S`; `env.sh` accepts
them because they are under `/pantheon/`. `R` below stands for
`scripts/env.sh env TMPDIR=$S/tmp ARIADNE_HOME=$S/home HOME=$S/sbx-home`.

```sh
S=/pantheon/scratch/ariadne/ui-quality/perf
# Synthetic sets (read-path timing only); --states N gives exactly N states per member
R node scripts/perf/make-synth-set.mjs $S/runs <srcSetId> <newSetId> 10 20261124T000010Z
R node scripts/perf/make-synth-set.mjs $S/runs <srcSetId> <newSetId> --states 5000 20261124T005000Z
ARIADNE_RUNS=$S/runs ARIADNE_LOCK=$S/out/crawl.lock R node --import tsx src/cli.ts measure --measure-config configs/flayr.measure.json <newSetId>
# B1-B3, B5-B6, B13-B14 (no server)
R node --max-old-space-size=16384 --import tsx scripts/perf/bench-checkpoint.ts <checkpoint.json> $S/out/cp 153 500 1000 2000 5000
R node --max-old-space-size=8192 --import tsx scripts/perf/bench-betweenness.ts <graph.json>... -- 500 1000 2000 5000
R node --max-old-space-size=16384 --import tsx scripts/perf/bench-read.ts $S/runs <setId> <snapshotId>...
R node --import tsx scripts/perf/bench-list.ts $S/runs 3
# B7, B8, B10-B12, B15, B22: against a sandbox instance; the base URL comes from its state.json (C6)
R scripts/perf/time-pages.sh <base_url> 5 /snapshots/<id>/states
R node scripts/perf/states-client.mjs <base_url> 3 <snapshotId>...
R node scripts/perf/graph-view.mjs <base_url> 3 <snapshotId>...
# B20-B22 and B19 on the fixture apps (127.0.0.1 only); stop run-fixtures by its PID
R node --import tsx scripts/perf/run-fixtures.mts $S/out/fixture-urls.json &
ARIADNE_RUNS=$S/fxruns ARIADNE_LOCK=$S/out/crawl.lock R scripts/perf/cpu-tree.sh $S/out/cpu.txt node --import tsx src/cli.ts crawl --config $S/cfg/exemplar.json --viewports desktop,tablet,mobile
R node scripts/perf/axe-cost.mjs <fixture url>... <base_url>/...
R node scripts/perf/reencode.mjs $S/fxruns/<fixture run>/screens/*.webp
```

`ARIADNE_LOCK` under `S` keeps a fixture crawl or a measure off the machine-wide crawl lock.
`cfg/exemplar.json` is the audit's exemplar config: target exemplar-fixture, `startUrl` from
`fixture-urls.json`, maxStates 30, maxDepth 5, timeLimitSec 1800, perRouteCap 6, maxActionsPerState 60,
actionDelayMs 3000, settleTimeoutMs 5000, maxLoadAvg 0, robots on, screenshots on.

**Real data.** A sandbox instance serves real crawl data only as
`scripts/ui-sandbox.sh start --mode perf --data local-real --source <folder>` (deny-all stub,
`<instance>/REAL-DATA`, `content_sha256` null). Never point capture, judging or SimMan at such an
instance, and never take a screenshot, trace or video of it: the UI renders the data's titles, routes and
URLs as text. The scripts launch Chromium with tracing, screenshots and video off and print counts,
bytes and times only. `reencode.mjs` reads images, so run it on fixture screenshots, never on a real
run's `screens/`.

## The flayr copy

`/pantheon/scratch/ariadne/ui-quality/perf/runs` (folder mode 0700 above it) holds:

- the copy of `flayr-signed-out-set-20261124T035351Z`, made as the audit made it: `set.json` (its
  `runDir` entries rewritten to the copy) and, for the members
  `flayr-signed-out-desktop-20261124T035424Z`, `flayr-signed-out-tablet-20261124T043952Z` and
  `flayr-signed-out-mobile-20261124T050958Z`, `graph.json`, `checkpoint.json` and `robots.json` only,
  byte-identical to the source under `lane-measure/runs`. No `screens/` and no image file.
  `ariadne measure` (this tree, `--measure-config configs/flayr.measure.json`, identical to
  lane-measure's) then added `scores.json` and `scores.sqlite` per member and `scores-set.json` to the
  set, and the copy was made read-only (`chmod -R a-w`; no file or folder of it has a write bit);
- three synthetic sets built from it with `make-synth-set.mjs` and measured the same way:
  ×4 (`…T035354Z`, members `…T000004Z`: 612, 624 and 488 states), ×10 (`…T035352Z`, members
  `…T000010Z`: 1,530, 1,560 and 1,220) and `--states 1000` (`…T035355Z`, members `…T001000Z`: 1,000
  each). After they were measured the whole `runs` folder was made read-only as well.

`/pantheon/scratch/ariadne/ui-quality/perf/runs-x1` holds hard links to the copy only (3 members and the
set), for the 3-run figure of B14. Both stay for `perf-baseline-budgets`; the audit's ×33 set was not
built (see B12 and B14 below). `perf-baseline-budgets` builds its 5,000-state set from the fixture seed,
not from this copy.

## Reproduction record (2026-12-02, tree at 635c579 plus this folder)

Inputs: the flayr copy above, served by one perf instance started with
`scripts/ui-sandbox.sh start --mode perf --data local-real --source /pantheon/scratch/ariadne/ui-quality/perf/runs`
(state.json: `mode: perf`, `stub: deny-all`, `data: local-real`, `content_sha256: null`; `REAL-DATA`
present; its `runs` identical to the source after every run). The same start without `--source`, or with
`--mode look` or `--mode act`, exited 1 with `local-real-needs-source` or `local-real-needs-perf`. The
standalone build is this tree's (`scripts/ui-sandbox.sh build`; see "Build note"). Host: 32 cores,
Node v24.18.1, shared with a production crawl and other teams' jobs; the 1-minute load during the runs
was 11.7 to 36.1. Figures below are counts and bytes only: no title, route or URL from the data.

### Structure counts: equal to the audit's

| Row | Count | Audit | Now | Equal |
|---|---|---|---|---|
| — | states per member (rows the states table renders) | 153 / 156 / 122 | 153 / 156 / 122 | yes |
| B12 | DOM nodes per states-table row | 57 | 57 (each row 57 or 58 elements; mean 57.12 / 57.03 / 57.02 for desktop / tablet / mobile; marginal (87,670 − 9,010) / (1,530 − 153) = 57.12) | yes |
| B8 | drawn edges per state, flayr desktop | 10.5 | 1,603 edges / 153 states = 10.48 | yes |
| B8 | where the 4,000-edge cap hits | ~380 states | ×4 desktop (612 states, 6,412 edges) is refused as too large; 4,000 / 10.48 = 382 | yes |
| B7 | edges drawn at 153 / 488 / 624 states | 1,603 / 2,604 / 3,764 | 1,603 / 2,604 / 3,764 | yes |
| B6 | betweenness passes to 1k / 5k / 10k / 20k states | 23 / 38 / 44 / 51 | 23 / 38 / 44 / 51 | yes |
| B3 | pretty graph.json hits V8's string limit | between 8,200 and 8,500 states | 8,200 writes (526,717,747 chars); 8,500 throws "Invalid string length" | yes |

Outside the rows the states table has 270 elements on every member (9,010 elements at 153 rows).

### Bytes

| Row | Figure | Audit | Now | Cause of a difference |
|---|---|---|---|---|
| B12 | states-table HTML @153 | 1.38 MB | 1,410,945 B (1,378 KB) | equal at the audit's precision |
| B12 | the same, gzip | 42 KB | 42,629 B (transfer 42 KB) | equal at the audit's precision |
| B12 | states-table HTML @1,530 | 13.4 MB | 13,763,141 B (13,441 KB) | equal at the audit's precision |
| B12 | states-table HTML @5,049 | 44.3 MB (1.07 MB gz) | not measured | the ×33 set was not built: 5,049 is above the 5,000 cap, and the 5,000-state set belongs to `perf-baseline-budgets` |
| B2 | checkpoint bytes per state | 39.3 KB | 6,012,226 B / 153 = 39.3 KB | equal |
| B9 (beside) | cytoscape / elkjs chunks fetched by the graph view | 437 KB / 1,478 KB | 437,296 B / 1,477,508 B | equal (B9 itself is a build figure; no script makes it) |
| B14 | graph.json + scores.json bytes @3 runs | 33 MB | 33 MB | equal |
| B14 | the same over the whole runs root | 2.35 GB @12 runs | 811 MB @12 runs | the root holds ×1, ×4, ×10 and a 1,000-state set; the audit's held ×33 instead of the 1,000-state set |
| B18 | screenshot bytes | 389 KB mean WebP (flayr) | 46 KB mean WebP (n = 9) | fixture screenshots: the story copies no `screens/` from flayr |
| B19 | lossy re-encode ratio | WebP 0.29× (20 flayr images) | 0.226× (9 fixture WebP, 0.4 → 0.1 MB) | fixture screenshots, as for B18. The audit's second half (JPEG for tall PNGs, 1.28×) is not reproduced: the fixture has no tall PNGs |

`scores.json` of the copy: 3,011,229 / 2,800,585 / 2,228,072 B (desktop / tablet / mobile). The audit
recorded no `scores.json` size, so there is nothing to compare; `src/measure` is unchanged between the
audited commit e2fd173 and 635c579, so measure wrote what the audited tree would have.

Element counts of B22 that differ (not among the structure counts above): the sandbox home 567 against
579, a state page 1,267 against 1,269, the states table 9,011 against 9,013 (axe-cost counts the injected
script tag: 9,010 + 1); the fixture pages are equal (20 and 29). The differences lie outside the table
rows, whose 57 elements are equal. `ui/app`, `ui/lib`, `ui/proxy.ts`, `ui/next.config.mjs` and the UI
packages are unchanged since e2fd173, so the cause is outside the UI's source: the server's environment
(the sandbox sets `ARIADNE_CURVES_REPO` to the fixture curves) or the build's tags. It is not narrowed to
one element here. The home page's 12-element gap has a likely data cause: the home page lists every run, and this
runs root holds a 1,000-state set where the audit's held the ×33 set. The 2-element gaps on the state page and the
states table remain unexplained.

`npm run typecheck` does not cover `scripts/perf/*.ts` (tsconfig includes src, test and spikes only); each script
was checked by running it.

The read-only flayr copy under `/pantheon/scratch/ariadne/ui-quality/perf/runs` is real data; a `REAL-DATA` marker
sits at `/pantheon/scratch/ariadne/ui-quality/perf/`, and perf-baseline-budgets must check it and serve the copy in
perf mode only.

### Timings, re-measured (never compared)

Each figure has the 1-minute load average of its run beside it.

| Row | Figure | Now | load1 |
|---|---|---|---|
| B1 | checkpoint write, median | 51 ms @153 · 191 ms @500 · 376 ms @1k · 928 ms @2k · 2.69 s @5k · 2.93 s @8.2k · 3.34 s @8.5k | 12.4–12.9 |
| B5 | betweenness | 5.3 / 1.5 / 0.9 ms on desktop / tablet / mobile · 0.12 s @1k · 0.62 s @2k · 4.42 s @5k · 25.0 s @10k | 12.6–15.0 |
| B6 | cadence CPU total (ns/VE from the 10k run; the audit's came from 20k) | 1.3 s @1k · 31 s @5k · 111 s @10k · 486 s @20k | 15.0 |
| B7 | graph view, layout / interactive | 3.8–4.1 / 4.4–4.8 s @153 · 10.6–17.2 / 11.8–19.0 s @488 · 15.1–15.8 / 16.3–17.3 s @624 | 11.7–11.9 · 12.9–22.2 · 16.2–18.1 |
| B10 | states table, server (curl, warm runs) | 54–171 ms @122–156 · 0.68–0.93 s @1,220–1,560 | 12.3–13.2 |
| B11 | states table, browser loadEventEnd | 0.28–0.38 s @122–156 · 3.4–4.3 s @1,530 | 12.3–12.5 |
| B13 | loadScores warm / read + sha256 | 15.3–15.7 / 7.8 ms @153 · 197–206 / 174 ms @1,530 | 14.9 |
| B14 | listRuns | 185–302 ms @3 runs · 3.6–6.1 s @12 runs (4.5 ms/MB); the home page over the 12 runs served in 3.7–4.1 s | 13.4–13.5 · 12.2–12.7 |
| B15 | flows page | 50–72 ms (×1) · 0.59–0.66 s (×10) | 11.9–12.2 |
| B16 | measure, CLI wall | 2.97 s @1,724 states (×4) · 7.13 s @4,310 (×10) · 5.11 s @3,000 (`--states 1000`) | 14.4–15.8 |
| B17 | screenshot share, exemplar fixture | 0.41–0.57 s of 30–31 s per member (1.4–1.8%) | 24.8 at the end (5 and 15 min: 22.6, 31.8) |
| B20 | crawl CPU, exemplar fixture, 3 viewports | 0.057 cores (123.6 s wall, 7.07 CPU s, 20 processes) | 24.8 at the end |
| B21 | crawl seconds per state, exemplar fixture | 10.0–10.3 (3 states per member) | 24.8 at the end (5 and 15 min: 22.6, 31.8) |
| B22 | axe-core first run | 39–54 ms @20–29 nodes · 170–199 ms @567 · 0.38–0.74 s @1,267 · 1.8–4.7 s @9,011; inject 101–249 ms | 16.9–36.1 |

The audit's app-fixture crawl (B17, B20, B21: 707 s at a 300 s limit per member) was not repeated; the
exemplar crawl ran `cpu-tree.sh` and `run-fixtures.mts` end to end.

### Every script exited 0 and wrote only under the scratch root

Each script ran through the lane wrapper (`scripts/env.sh`) with `TMPDIR`, `ARIADNE_HOME` and `HOME` under
`S`. After each run a search for files newer than a marker made just before it, in the worktree, the
lane's temp and home folders, the sandbox HOME, `/tmp` and `/var/tmp`, found nothing. `S` holds no image,
video or trace archive from the real-data instance (the only images are the 9 fixture screenshots under
`S/fxruns`), and no capture root (`index.json`) was written from it.

### Build note

`scripts/ui-sandbox.sh build` at 635c579 exits 1 in the UI's postbuild `check-trace.mjs` ("ui/e2e is in the
standalone output"): Turbopack traced `ui/e2e/known-failures/viewer-guide/*.json` into every page's
`.nft.json`. `next build` itself succeeded and `copy-standalone-assets.mjs` runs before the check, so the
standalone server and its static assets were complete, and the record above was taken from that output.
Commit 0ff7397 (`outputFileTracingExcludes` for `e2e/**` in `ui/next.config.mjs`, on
`feat/ui-quality-passes`) fixes it. With 0ff7397 picked onto this branch the build exits 0 (check-trace
ok), and a perf instance of that build serving the three ×1 members (`--source .../perf/runs-x1`) gave
the same figures: rows 153 / 156 / 122, 57 elements per row (min 57, max 58, means 57.12 / 57.03 / 57.02,
270 elements outside the rows), HTML 1,378 / 1,404 / 1,104 KB and 42 / 44 / 36 KB transferred, 9,010 /
9,166 / 7,227 elements, and 1,603 edges drawn for 153 desktop states (load1 54 to 58).

### Start note

A perf instance serving the whole `runs` folder (12 runs, 1 GB) started at load1 about 20 but not at about
60: `start` waits for a 200 on `/` with a 5 s probe, the home page lists every run (3.7 to 6 s here), and
each timed-out probe leaves another listing running, so the server never answers in time. The
confirmation run above therefore served `runs-x1`. A caller that needs the larger sets served should start
the instance when the host is quieter, or serve a smaller folder.
