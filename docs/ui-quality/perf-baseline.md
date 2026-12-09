# UI Performance Baseline and Budgets (`perf-baseline-budgets`)

Baseline recorded against commit `8024f66c194767671143c15539a599cc77a543bc` (`feat/ui-quality-passes`, Next.js 16.4.6 standalone build `/pantheon/scratch/ariadne/ui-sandbox/builds/8024f66c194767671143c15539a599cc77a543bc`, Node v24.18.1, Playwright Chromium, 32-core host). All measurements ran sequentially under `/pantheon/scratch/ariadne/ui-quality/timing.lock` (`flock`) with zero paid API calls and with `trace`, `screenshot`, and `video` disabled (`"off"`).

No wall-time budget is asserted anywhere in this story. All budgets in `scripts/perf/budgets.json` assert deterministic counts or bytes; wall time is reported only as an interleaved A/B ratio with both builds served side by side.

---

## 1. Disk Budget (Checked Before Generation)

Before generating the two large synthetic sets (`10x` and `synthetic-5000`) from the frozen fixture seed, peak disk usage under `/pantheon` was budgeted as follows:

| Item | Per member (3 members: desktop, tablet, mobile) | Estimated total | Actual on disk | Notes |
|---|---:|---:|---:|---|
| `1x` (frozen fixture seed) | already on disk | 0 MiB new | 16 MiB (existing seed) | Served directly by `ui-sandbox.sh start --mode perf --data fixture` |
| `10x` set (200 states/member) | ~15 MiB (`graph.json` + `scores.json` + `scores.sqlite`) | ~45 MiB | 42 MiB | Temporary scratch; deleted after baseline is recorded |
| `synthetic-5000` set (5,000 states/member) | ~700 MiB (`graph.json` ~50 MiB, `scores.json` ~420 MiB, `scores.sqlite` ~235 MiB) | ~2.1 GiB | 1.7 GiB | Kept at `/pantheon/scratch/ariadne/ui-quality/synthetic-5000` for Step 6 budget specs |
| Live perf sandbox instance copy (`--data local-real`) | up to 1× copy of `synthetic-5000` | ~2.1 GiB | ~1.7 GiB while running | Copied into `<instance>/runs` while active; removed after stop |
| Safety headroom (2× margin on peak) | — | ~4.3 GiB | — | Covers temporary write buffers and concurrent host activity |
| **Total disk budget gate** | — | **8.5 GiB (8,912,896 KiB)** | — | Generation aborts if `/pantheon` free space is below 8.5 GiB |

**Pre-generation gate check (`df -k /pantheon` before generating `10x` and `synthetic-5000`):**
- Available on `/pantheon`: `43,701,768 KiB` (`41.68 GiB`) >= `8,912,896 KiB` (`8.5 GiB`) — **PASS**.
- Free space after generation (with `synthetic-5000` kept on disk): `43,634,808 KiB` (`41.61 GiB`).

---

## 2. Synthetic Data Sets, Ownership, Rebuild, and Cleanup

All three sets derive solely from the frozen fixture seed at `/pantheon/scratch/ariadne/ui-sandbox/seed/runs` (none built from any flayr copy):

- **Frozen fixture seed ID (`seed_id`)**: `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d`
- **Owner of `synthetic-5000`**: `perf-baseline-budgets`
- **Kept path on disk (for Step 6 budget specs)**: `/pantheon/scratch/ariadne/ui-quality/synthetic-5000` (`1.7 GiB`)
- **Delete command (run when the epic's kept directories are cleaned up)**:
  ```bash
  rm -rf /pantheon/scratch/ariadne/ui-quality/synthetic-5000
  ```

| Set | States / member | Edges / member | Members | Served via (`SEC MAJ-2`) | State file metadata | On-disk status |
|---|---:|---:|---|---|---|---|
| `1x` | 20 | 88 | 3 (desktop, tablet, mobile) + compare & flow seed sets | `scripts/ui-sandbox.sh start --build <buildDir> --mode perf --data fixture` | `mode: perf`, `data: fixture`, `seed_id: 88105fd5...`, `content_sha256` present, no `REAL-DATA` | Frozen seed (16 MiB); instance deleted on stop |
| `10x` (`@one-page` ref) | 200 | 880 | 3 (desktop, tablet, mobile) | `scripts/ui-sandbox.sh start --build <buildDir> --mode perf --data local-real --source <setDir>` | `mode: perf`, `data: local-real`, `seed_id: null`, `content_sha256: null`, `REAL-DATA` present | Temporary (42 MiB); deleted after baseline |
| `synthetic-5000` | **5,000** (exact) | 22,000 | 3 (desktop, tablet, mobile) | `scripts/ui-sandbox.sh start --build <buildDir> --mode perf --data local-real --source /pantheon/scratch/ariadne/ui-quality/synthetic-5000` | `mode: perf`, `data: local-real`, `seed_id: null`, `content_sha256: null`, `REAL-DATA` present | **Kept** at `/pantheon/scratch/ariadne/ui-quality/synthetic-5000` (1.7 GiB) |

### Rebuild commands

- **`1x` (no generation step required)**:
  ```bash
  scripts/ui-sandbox.sh start --build /pantheon/scratch/ariadne/ui-sandbox/builds/<sha> --mode perf --data fixture
  ```
- **`10x` (200 states per member, `@one-page` reference)**:
  ```bash
  node scripts/perf/make-synth-set.mjs \
    --src /pantheon/scratch/ariadne/ui-sandbox/seed/runs \
    --set seedapp-signed-out-set-20261202T093015Z \
    --out /pantheon/scratch/ariadne/uq/perf-baseline-budgets/set-10x \
    --states 200 --suffix 20261202T100000Z
  # Then score the 3 member snapshots and set summary with ariadne measure.
  ```
- **`synthetic-5000` (5,000 states per member)**:
  ```bash
  node scripts/perf/make-synth-set.mjs \
    --src /pantheon/scratch/ariadne/ui-sandbox/seed/runs \
    --set seedapp-signed-out-set-20261202T093015Z \
    --out /pantheon/scratch/ariadne/ui-quality/synthetic-5000 \
    --states 5000 --suffix 20261202T005000Z
  # Score each member via measureRun() and serialize scores.json compactly (see V8 string-length note below).
  ```

### Finding on 5,000-state `scores.json` serialization (V8 512 MiB string limit)

`ariadne measure` pretty-prints `scores.json` with 2-space indentation (`writeScoresJson`). At 5,000 states on a ring-linked synthetic graph, auto-flow extraction hits `MAX_AUTO_FLOW_STEPS = 200_000`, making the pretty-printed desktop `scores.json` `625,473,929` bytes (`596.5 MiB`). Because `src/read/scores.ts` (`parsedScores`) decodes the whole file into one JS string via `new TextDecoder().decode(bytes)`, V8 rejects files above `0x1fffffe8` bytes (`536,870,888` B) with `ERR_STRING_TOO_LONG`.

Writing the exact same `measureRun()` `ScoresFile` object with compact JSON (`JSON.stringify(res.scores)`) shrinks `scores.json` to `261,964,390` B (desktop), `220,601,021` B (tablet), and `220,630,924` B (mobile) — semantically identical JSON that loads with `stale: null`, 5,000 states, and 24 leaf quantile keys in `createReadApi()` and the live UI. Step 6 (`perf-read-caches` / read layer) should be aware of this ceiling for any pretty-printed large run.

---

## 3. Baseline Table (Per C11 Row and Data Size)

All timings include the host's 1-minute load average (`load1`, 32-core host) beside them. For `local-real` instances (`10x` and `synthetic-5000`), only counts, bytes, ratios, and timings are recorded (no crawled titles, routes, or URLs — `SEC MIN-4`).

### 3a. Browser & View Metrics (Desktop 1440×900, 1× CPU, CDP `Performance.getMetrics`)

| C11 Budget ID | View | Size | HTML bytes | Transfer bytes | DOM nodes | HTTP reqs | Bytes hashed / warm req | Graph parses / view | Layout runs (1st / 2nd visit) | Polls / min | Server CPU `process.cpuUsage()` | Browser CDP Task / Script / Layout ms (`load1`) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| `states-html-bytes` & `states-dom-nodes` | `states-table` | `1x` (20) | 220,699 | 13,004 | 1,420 | 11 | 838,070 | n/a | n/a | n/a | 1.99 ms in-proc warm read (`load1 5.62`); live HTTP CPU N/A (see note 1) | 168.28 / 28.94 / 48.93 (`load1 6.26`) |
| `states-html-bytes` & `states-dom-nodes` | `states-table` | `10x` (200, `@one-page`) | **1,826,939** | 44,424 | **11,711** | 11 | 17,743,168 | n/a | n/a | n/a | 23.77 ms in-proc warm read (`load1 6.34`); live HTTP CPU N/A (note 1) | 360.34 / 49.02 / 95.17 (`load1 5.49`) |
| `states-html-bytes` & `states-dom-nodes` | `states-table` | `synthetic-5000` (5,000) | **44,796,957** | 869,676 | **286,270** | 11 | 571,236,325 | n/a | n/a | n/a | 1,503.18 ms in-proc warm read (`load1 9.41`); live HTTP CPU N/A (note 1) | 10,825.34 / 571.81 / 3,316.89 (`load1 5.53`) |
| `graph-second-visit-layout-runs` | `app-graph` | `1x` (20) | 49,090 | 8,735 | 385 | 17 | n/a | n/a | **1 / 1** (`348 ms` / `333 ms` ELK) | n/a | 0.82 ms in-proc `loadGraph` (`load1 5.62`); live HTTP CPU N/A (note 1) | 1st: 323.92 / 91.09 / 24.84 (`load1 6.37`); 2nd: 156.81 / 51.04 / 2.14 (`load1 6.37`) |
| `graph-second-visit-layout-runs` | `app-graph` | `10x` (200) | 251,240 | 19,817 | 1,937 | 17 | n/a | n/a | **1 / 1** (`2,648 ms` / `2,465 ms` ELK) | n/a | 19.84 ms in-proc `loadGraph` (`load1 6.34`); live HTTP CPU N/A (note 1) | 1st: 723.79 / 282.93 / 22.72 (`load1 6.54`); 2nd: 565.44 / 247.41 / 5.07 (`load1 6.18`) |
| `graph-second-visit-layout-runs` | `app-graph` | `synthetic-5000` (5,000) | 5,762,009 | 282,412 | 43,451 | 11 | n/a | n/a | **0 / 0** (`phase: too-large`, >4,000 edge cap) | n/a | 249.56 ms in-proc `loadGraph` (`load1 9.41`); live HTTP CPU N/A (note 1) | 1st: 804.06 / 205.36 / 129.52 (`load1 5.28`); 2nd: 681.40 / 195.64 / 95.91 (`load1 5.26`) |
| `progress-polls-per-minute` | `progress` | `1x` (sandbox seed jobs) | 40,180 | 8,071 | 281 | 9 initial | n/a | n/a | n/a | **120 / min** (60 job API + 60 RSC refresh, `load1 5.62`) | Live HTTP CPU N/A (note 1; reported-only row) | 78.14 / 17.00 / 7.67 (`load1 6.08`) |
| `progress-polls-per-minute` | `progress` | `10x` (no active jobs) | 12,104 | 4,019 | 74 | 9 | n/a | n/a | n/a | 0 / min (empty `home/jobs`) | Live HTTP CPU N/A (note 1) | 57.23 / 13.07 / 7.04 (`load1 6.37`) |
| `progress-polls-per-minute` | `progress` | `synthetic-5000` (no active jobs) | 12,110 | 4,032 | 74 | 9 | n/a | n/a | n/a | 0 / min (empty `home/jobs`) | Live HTTP CPU N/A (note 1) | 59.00 / 13.93 / 6.06 (`load1 6.24`) |
| `read-warm-bytes-hashed` | `states-table` (read layer) | `1x` (20) | see above | see above | see above | see above | **838,070** (516,319 `loadScores` + 321,751 `leafQuantiles`) | n/a | n/a | n/a | `loadScores` warm 1.30 / 1.17 ms; `leafQuantiles` warm 0.69 ms (`load1 5.62`) | see `states-table` `1x` |
| `read-warm-bytes-hashed` | `states-table` (read layer) | `10x` (200) | see above | see above | see above | see above | **17,743,168** (9,818,115 + 7,925,053) | n/a | n/a | n/a | `loadScores` warm 10.71 / 10.60 ms; `leafQuantiles` warm 13.06 ms (`load1 6.34`) | see `states-table` `10x` |
| `read-warm-bytes-hashed` | `states-table` (read layer) | `synthetic-5000` (5,000) | see above | see above | see above | see above | **571,236,325** (309,271,935 + 261,964,390) | n/a | n/a | n/a | `loadScores` warm 863.04 / 840.66 ms; `leafQuantiles` warm 640.14 ms (`load1 9.41`) | see `states-table` `synthetic-5000` |
| `screenshot-graph-parses-per-view` | `viewport-compare` | `1x` (compare seed) | 58,967 | 9,069 | 404 | 15 (3 screenshot reqs) | n/a | **3** (3 distinct snapshots; 1/snapshot) | n/a | n/a | 2.30 ms in-proc (`load1 5.62`); live HTTP CPU N/A (note 1) | 77.78 / 22.01 / 6.80 (`load1 6.08`) |
| `screenshot-graph-parses-per-view` | `flow-detail` (same-snapshot multi-shot) | `1x` (seed flow) | 70,449 | 9,734 | 455 | 16 (4 screenshot reqs) | n/a | **4** (1 distinct snapshot; **4× over budget <= 1**) | n/a | n/a | 1.59 ms in-proc (`load1 5.62`); live HTTP CPU N/A (note 1) | 99.21 / 21.17 / 17.00 (`load1 5.99`) |
| `screenshot-graph-parses-per-view` | `viewport-compare` / `flow-detail` | `10x` & `synthetic-5000` | n/a (note 2) | n/a | n/a | 0 screenshot reqs | n/a | 0 (note 2) | n/a | n/a | n/a (note 2) | n/a (note 2) |

**Notes on baseline table:**
1. **Server-side per-request `process.cpuUsage()`**: Today's server (`src/read/*`, `ui/app/*`) does not expose a per-request server CPU header or telemetry endpoint, and this story modifies no file under `src/` or `ui/`. Server-layer CPU is therefore measured directly in-process via `process.cpuUsage()` calling `createReadApi()` (`loadScores`, `leafQuantiles`, `loadGraph`, `screenshotPath`, `listRuns`) against each set's `runs/` directory (table 3b below). Live per-request server counters for warm bytes hashed and screenshot graph parses will be exposed and asserted in Step 6 stories **`perf-read-caches`** (`ui/e2e/perf/read-cache-budget.spec.ts`) and **`perf-screenshot-route`** (`ui/e2e/perf/screenshot-budget.spec.ts`).
2. **Screenshots on `10x` and `synthetic-5000`**: `scripts/perf/make-synth-set.mjs` intentionally sets `screenshot: null` on synthesized states to keep set size within disk budget, so synthetic sets emit 0 `/api/screenshot/*` requests. The C11 budget row `screenshot-graph-parses-per-view` therefore targets `seed: "sandbox"` (`1x` fixture seed, where both `viewport-compare` across 3 distinct snapshots and `flow-detail` with 4 screenshots from 1 snapshot are present).
3. **Progress page state for `progress-polls-per-minute` (`1x` sandbox)**: `ui-sandbox.sh start` populates the `1x` instance from the frozen seed and restamps the active job heartbeat (`1 restamped job(s)`). At measurement time the `/progress` page displayed 1 active running card (`hasRunningCard: true`, `hasRunningSection: true`, `notResponding: true` due to the stalled sibling job) and 1 queued row (`queueRows: 1`). Over a 20.0 s observation window, `use-job.ts` (`POLL_MS = 1000`) issued 20 `GET /api/jobs/<id>` requests (`60/min`) and `ProgressLive.tsx` triggered 20 `router.refresh()` RSC fetches (`60/min`), totaling **`120 polls/min`** (`load1: 5.62`). This row is reported only (`value: null`, `asserted_in: null`).

### 3b. Read-Layer Breakdown (`process.cpuUsage()` in-process against `createReadApi()`)

| Operation | `1x` (20 states, `load1 5.62`) | `10x` (200 states, `load1 6.34`) | `synthetic-5000` (5,000 states, `load1 9.41`) |
|---|---:|---:|---:|
| `scores.json` size (bytes) | 321,751 | 7,925,053 | 261,964,390 |
| `graph.json` size (bytes) | 194,568 | 1,893,062 | 47,307,545 |
| `loadScores` cold CPU (user + sys) / wall ms | 12.30 ms (10.40 + 1.91) / 8.02 ms | 87.15 ms (70.61 + 16.55) / 68.86 ms | 4,169.73 ms (3,719.68 + 450.06) / 2,640.16 ms |
| `loadScores` warm #1 CPU / wall ms | 1.30 ms / 1.06 ms | 10.71 ms / 10.21 ms | 863.04 ms / 292.57 ms |
| `loadScores` warm #2 CPU / wall ms | 1.17 ms / 1.09 ms | 10.60 ms / 10.29 ms | 840.66 ms / 297.03 ms |
| `leafQuantiles` cold CPU / wall ms | 2.18 ms / 2.02 ms | 69.19 ms / 14.93 ms | 993.99 ms / 381.75 ms |
| `leafQuantiles` warm CPU / wall ms | 0.69 ms / 0.64 ms | 13.06 ms / 8.47 ms | 640.14 ms / 217.59 ms |
| `loadGraph` warm parse CPU / wall ms | 0.82 ms / 0.81 ms | 19.84 ms / 11.87 ms | 249.56 ms / 142.52 ms |
| `listRuns` CPU / wall ms | 62.36 ms / 57.75 ms | 98.04 ms / 90.84 ms | 9,557.06 ms / 5,188.83 ms |
| **Warm bytes hashed per states-table request** | **838,070 B** | **17,743,168 B** | **571,236,325 B** |

---

## 4. Phone Profile Ratios (`390×844`, Scale 2, Touch, 4× CPU Throttling)

Measured by `scripts/perf/cdp-profile.mjs` using CDP `Emulation.setCPUThrottlingRate({ rate: 4 })`. Every cell gives the ratio `phone / desktop` (unthrottled `1440×900`, `1×` CPU) alongside the desktop and phone milliseconds and `load1`:

| View | Size | Task ratio (`phone / desk` ms) | Script ratio (`phone / desk` ms) | Layout ratio (`phone / desk` ms) | `load1` |
|---|---|---:|---:|---:|---:|
| `states-table` | `1x` (20) | **2.556×** (430.04 / 168.28) | **3.632×** (105.10 / 28.94) | **1.161×** (56.82 / 48.93) | 6.26 |
| `states-table` | `10x` (200) | **4.258×** (1,534.30 / 360.34) | **4.595×** (225.26 / 49.02) | **3.227×** (307.07 / 95.17) | 5.49 |
| `states-table` | `synthetic-5000` (5,000) | **3.683×** (39,873.92 / 10,825.34) | **1.301×** (743.65 / 571.81) | **3.922×** (13,008.15 / 3,316.89) | 5.47 |
| `app-graph` | `1x` (20) | **3.146×** (1,019.19 / 323.92) | **3.567×** (324.89 / 91.09) | **1.132×** (28.11 / 24.84) | 6.50 |
| `app-graph` | `10x` (200) | **3.512×** (2,542.06 / 723.79) | **3.898×** (1,102.87 / 282.93) | **1.837×** (41.73 / 22.72) | 5.84 |
| `app-graph` | `synthetic-5000` (5,000, `too-large`) | **4.137×** (3,326.10 / 804.06) | **3.551×** (729.26 / 205.36) | **4.452×** (576.66 / 129.52) | 5.19 |
| `progress` | `1x` (sandbox seed jobs) | **4.003×** (312.82 / 78.14) | **4.647×** (79.00 / 17.00) | **2.931×** (22.48 / 7.67) | 6.08 |
| `progress` | `10x` (no active jobs) | **4.145×** (237.24 / 57.23) | **4.194×** (54.81 / 13.07) | **2.943×** (20.72 / 7.04) | 6.37 |
| `progress` | `synthetic-5000` (no active jobs) | **4.237×** (249.96 / 59.00) | **4.499×** (62.67 / 13.93) | **2.464×** (14.93 / 6.06) | 6.49 |
| `viewport-compare` | `1x` (compare seed) | **4.145×** (322.38 / 77.78) | **4.303×** (94.70 / 22.01) | **3.225×** (21.93 / 6.80) | 5.99 |
| `flow-detail` | `1x` (seed flow) | **3.220×** (319.49 / 99.21) | **3.776×** (79.93 / 21.17) | **2.181×** (37.08 / 17.00) | 5.99 |

Second-visit `app-graph` phone timings (also re-running ELK layout on visit 2):
- `1x`: phone visit 2 `653.53 / 211.77 / 7.60 ms` (`layoutRuns: 1`, `load1 6.50`) vs desktop visit 2 `156.81 / 51.04 / 2.14 ms` (`load1 6.37`).
- `10x`: phone visit 2 `2,097.18 / 966.74 / 20.88 ms` (`layoutRuns: 1`, `load1 5.84`) vs desktop visit 2 `565.44 / 247.41 / 5.07 ms` (`load1 6.18`).
- `synthetic-5000` (`too-large`): phone visit 2 `2,622.36 / 684.08 / 388.34 ms` (`layoutRuns: 0`, `load1 5.19`) vs desktop visit 2 `681.40 / 195.64 / 95.91 ms` (`load1 5.26`).

---

## 5. Interleaved A/B Harness (`scripts/perf/ab.mjs`)

Verified with the same build directory (`/pantheon/scratch/ariadne/ui-sandbox/builds/8024f66c194767671143c15539a599cc77a543bc`) on both sides, served simultaneously on two `perf` sandbox ports (`3310` and `3311`), 1 warmup pair + 10 alternating A/B pairs. The harness asserts nothing on wall time.

| Label | Data mode | Build A / B SHA | Ports | Pairs | Median ratio (`B / A`) | Min ratio | Max ratio | A median ms | B median ms | `load1` (start / end) |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| `states-table-1x` | `fixture` | `8024f66c` / `8024f66c` | 3310 / 3311 | 10 | **1.0257** | **0.8410** | 1.1561 | 24.27 | 24.79 | 9.06 / 9.06 |
| `states-table-10x` | `local-real` | `8024f66c` / `8024f66c` | 3310 / 3311 | 10 | **1.0169** | **0.7087** | 1.4287 | 103.13 | 106.58 | 8.73 / 8.73 |

Both same-build sanity runs center near `1.02` as expected when comparing identical builds under concurrent host load (`load1 ~ 8.7–9.1`).

---

## 6. Task-Level Measure (`scripts/perf/task-measure.mjs`)

**Defined task**: Open the states table for a snapshot, sort across all states by leaf **`items.controls`** in ascending order (`dir = asc`), and navigate to the state ranked **`N`** (opening its state detail page). Supports both today's unpaginated table (1 page) and Step 6's paginated table (follows `nav.pager a[rel="next"]` until reaching rank `N`).

**Chosen parameters**:
- Leaf column: **`items.controls`** (`dir: asc`)
- Target rank **`N`**: `15` on `1x` (20 states), `150` on `10x` (200 states), **`250`** on `synthetic-5000` (5,000 states — sits on page 2 once 200-row pagination lands in Step 6, ensuring the task exercises real cross-page navigation).

| Set | Rank `N` | Total HTTP reqs | Total HTML bytes | Total decoded bytes | Total transfer bytes | CDP Task ms | CDP Script ms | CDP Layout ms | Wall ms | `load1` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `1x` (20 states) | 15 | 35 | 523,212 | 2,043,639 | 242,870 | 367.85 | 70.02 | 72.15 | 1,153.7 | 5.16 |
| `10x` (200 states) | 150 | 34 | 3,731,307 | 5,214,180 | 260,124 | 1,054.10 | 162.27 | 227.83 | 2,096.3 | 4.90 |
| `synthetic-5000` (5,000 states) | 250 | 34 | **89,669,695** | 91,152,568 | 1,715,482 | **31,183.99** | 1,049.95 | 9,689.10 | 49,747.1 | 5.13 |

### Per-step breakdown (`synthetic-5000`, `items.controls`, `asc`, rank `250`, `load1 5.13`)

| Step | Rows on page | Reqs | HTML bytes | Transfer bytes | CDP Task ms | CDP Script ms | CDP Layout ms | Wall ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. `open-states-table` | 5,000 | 11 | 44,796,957 | 1,024,660 | 16,206.74 | 679.96 | 5,319.03 | 21,893.5 |
| 2. `sort-by-leaf` (`aria-sort="ascending"`) | 5,000 | 11 | 44,797,387 | 668,096 | 14,681.78 | 359.99 | 4,342.19 | 20,915.6 |
| 3. `reach-rank-n` (rank 250, 1 page visited, detail DOM 535) | — | 12 | 75,351 | 22,726 | 295.47 | 10.00 | 27.88 | 4,357.4 |

---

## 7. Budgets (`scripts/perf/budgets.json`, Schema 1 / Contract C11)

`scripts/perf/budgets.json` encodes all six Contract C11 rows (`schema: 1`). Every row uses the single C11 shape (`id`, `metric`, `view`, `comparator`, `value` or `reference` [+ optional `factor`], `seed`, `at_states`, `asserted_in`) and validates cleanly against `readBudgets()` (`scripts/ui-quality/scorecard.ts`) and `loadManifest()` (`scripts/ui-quality/manifest.ts`, confirming all 4 C1 view cross-references).

| Budget ID | Metric | View | Target | Concrete numeric target from baseline | Baseline @ target size | `seed` | `at_states` | `asserted_in` |
|---|---|---|---|---:|---:|---|---:|---|
| `states-html-bytes` | `html_bytes` | `states-table` | `<= states-html-bytes@one-page × 1.10` | **<= 2,009,633 B** (`1.10 × 1,826,939`) | 44,796,957 B (22.3× over) | `synthetic-5000` | 5000 | `ui/e2e/perf/states-budget.spec.ts` |
| `states-dom-nodes` | `dom_nodes` | `states-table` | `<= states-dom-nodes@one-page × 1.10` | **<= 12,882** (`1.10 × 11,711`) | 286,270 (22.2× over) | `synthetic-5000` | 5000 | `ui/e2e/perf/states-budget.spec.ts` |
| `graph-second-visit-layout-runs` | `layout_runs` | `app-graph` | `<= 0` | **<= 0** | 1 (1x & 10x) | `sandbox` | `null` | `ui/e2e/perf/graph-budget.spec.ts` |
| `progress-polls-per-minute` | `polls_per_minute` | `progress` | `null` (reported, not asserted) | reported only | 120 / min (1x sandbox) | `sandbox` | `null` | `null` |
| `read-warm-bytes-hashed` | `bytes_hashed` | `states-table` | `<= 0` | **<= 0 B** | 571,236,325 B | `synthetic-5000` | 5000 | `ui/e2e/perf/read-cache-budget.spec.ts` |
| `screenshot-graph-parses-per-view` | `graph_parses` | `viewport-compare` | `<= distinct_snapshots_on_view` | **<= 1 / distinct snapshot** (3 on `viewport-compare`, 1 on `flow-detail`) | 3 (`viewport-compare`), 4 (`flow-detail`, 4× over) | `sandbox` | `null` | `ui/e2e/perf/screenshot-budget.spec.ts` |

---

## 8. Sandbox `perf` Project & Security Verification (`AC 8`, `AC 9`, `SEC MAJ-2`, `SEC MIN-4`)

- **Playwright `perf` project (`AC 8`)**: Verified against a live `perf` instance serving `synthetic-5000` with `ARIADNE_SANDBOX_STATE=<instance/state.json>`:
  - `npx playwright test --config playwright.sandbox.config.ts --project perf --list` in `ui/` resolved `baseURL` (`http://127.0.0.1:3310`) from `state.json`, selected only project `perf` with `testMatch: ["perf/**/*.spec.ts"]` (matching every `asserted_in` path `ui/e2e/perf/*.spec.ts` in `scripts/perf/budgets.json`), and printed `Total: 0 tests in 0 files` (expected in Step 4 because no spec exists under `ui/e2e/perf/` until Step 6).
- **Timing lock (`AC 9`)**: `/pantheon/scratch/ariadne/ui-quality/timing.lock` was held via `flock` across every measurement run and automatically released on exit/error.
- **`SEC MAJ-2`**:
  - `1x`: started with `--mode perf --data fixture`; `state.json` recorded `mode: "perf"`, `data: "fixture"`, `seed_id: "88105fd5..."`, non-null `content_sha256`, and no `REAL-DATA` marker.
  - `10x` and `synthetic-5000`: started with `--mode perf --data local-real --source <setDir>`; `state.json` recorded `mode: "perf"`, `data: "local-real"`, `seed_id: null`, `content_sha256: null`, and `<instance>/REAL-DATA` existed on disk.
- **`SEC MIN-4`**:
  - `ui/playwright.sandbox.config.ts` `perf` project resolved `use.trace: "off"`, `use.screenshot: "off"`, `use.video: "off"`.
  - All three new scripts (`scripts/perf/ab.mjs`, `scripts/perf/cdp-profile.mjs`, `scripts/perf/task-measure.mjs`) enforce `MEDIA_RECORDING = { trace: "off", screenshot: "off", video: "off" }`, never enable tracing/screenshots/video, write no capture root, and never emit crawled titles, routes, or URLs.

---

## 9. Method Per Count

| Metric | Tool / Method |
|---|---|
| `html_bytes` | `performance.getEntriesByType("navigation")[0].decodedBodySize` inside `scripts/perf/cdp-profile.mjs` and `scripts/perf/task-measure.mjs` (falls back to `response.body().length` for small documents; Navigation Timing accurately reports 44.8 MB streaming HTML where CDP `response.body()` overflows buffer). |
| `transfer_bytes` | `performance.getEntriesByType("navigation")[0].transferSize` (single-view) and max of CDP `Network.loadingFinished` `encodedDataLength` vs Navigation + Resource Timing `transferSize` (multi-step task). |
| `dom_nodes` | `document.getElementsByTagName("*").length` after `load` and settle in `scripts/perf/cdp-profile.mjs`. |
| `requests` | Browser `page.on("request")` count in `cdp-profile.mjs` and CDP `Network.responseReceived` count in `task-measure.mjs`. |
| `bytes_hashed` | Deterministic file-size sum of `scores.json` + `graph.json` hashed by `src/read/scores.ts` (`loadScores` hashes both `scores.json` and `graph.json` on every warm call; `leafQuantiles` hashes `scores.json` on every warm call; verified in-process via `createReadApi()`). |
| `graph_parses` | Count of `GET /api/screenshot/<snapshotId>/<stateId>` requests on the view (`cdp-profile.mjs`) paired with in-process `createReadApi().screenshotPath()` calls, because `src/read/screenshots.ts` calls `loadGraph(snapshotId)` on every screenshot request. |
| `layout_runs` | `data-layout-runs` attribute on `[data-graph-canvas]` (`ui/app/components/AppGraph.tsx`) read on first visit and on second visit after navigating away to `/progress` and back (`cdp-profile.mjs --second-visit`). |
| `polls_per_minute` | Count of `GET /api/jobs/*` requests and `/progress` RSC refresh requests observed over a 20.0 s window on `/progress` against the `1x` fixture perf instance, scaled by `60 / windowSec`. |
| Server CPU (`process.cpuUsage()`) | In-process `process.cpuUsage(before)` delta (`(user + system) / 1000` ms) around `createReadApi()` calls (`loadScores`, `leafQuantiles`, `loadGraph`, `screenshotPath`, `listRuns`) against each set's `runs/` directory. |
| Browser CDP Task / Script / Layout ms | CDP `Performance.getMetrics` (`TaskDuration`, `ScriptDuration`, `LayoutDuration` in seconds × 1000). Cross-document navigations are detected via `performance.timeOrigin` so Chromium's per-navigation counter reset is never mis-subtracted; multi-step tasks sum per-navigation durations. |
| Phone ratios (`390×844`, 4× CPU) | `scripts/perf/cdp-profile.mjs` with `{ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }` and CDP `Emulation.setCPUThrottlingRate({ rate: 4 })`, divided by the same row's unthrottled desktop (`1440×900`, `1×` CPU) value. |
| Interleaved A/B ratios | `scripts/perf/ab.mjs` starts two `perf` sandbox instances side by side, runs warmup requests, then executes `>= 10` alternating `A, B, A, B, ...` Node `http.get` pairs and computes `median(B_i / A_i)` and `min(B_i / A_i)`. |
| 1-minute load average (`load1`) | `os.loadavg()[0]` recorded beside every browser CDP timing, read-layer CPU timing, poll measurement, task measurement, and A/B run. |
