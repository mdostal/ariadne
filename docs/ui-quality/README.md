# UI quality passes: base and first measurements

This is the first record of the plan `ui-quality-passes` (story `epic-base-and-timing`). It names the
commits the plan builds on, gives the result of one run of each test suite at that tip, the time the
browser suite took and the host load beside it, the number of browser-suite slots, and the current
line numbers of the `src/` lines that later stories cite.

Every figure here was taken once, on 2026-12-02 (UTC), on the shared host (32 cores). Nothing was
retried. Later files of this folder (the proof, the calibration, the performance baseline, the spend
ledger, the findings and the scorecards) are added by their own stories.

## 1. Base SHAs

| What | SHA | Note |
|---|---|---|
| Planned base | `7567073a9b10ac474ec9015449e047eb407dd324` | "Merge origin/main (PANT-1388 measures, PANT-1389 chart viewer, PANT-1391 guide) into ui-complexity-scoring" |
| Contrast port, first commit | `89f0e440135372b4e2b182630e6ff62d577771cc` | "Contrast pass runs inside the crawl safety layers (probe browser); contrast re-enabled" |
| Contrast port, review fixes | `d8c857baaf02f5ea6549ae295eba6a1d66d4ad4f`, `c41b5d2f328ab137f233fcab839f406d1bdd28f3` | The other two commits on `lane/contrast-port` (its tip is `c41b5d2`) |
| The commit that brought the contrast port in | `2cd5e7dd94f4d10c306174cce5f65b3fc7d6baa5` | "Merge lane/contrast-port: contrast pass inside the crawl safety layers", a merge on `feat/ui-complexity-scoring` |
| Landed base the plan was cut from | `f73e63ae73bc11f0884e8cbd0ecb1920f85c0c8c` | Tip of `feat/ui-complexity-scoring` (see `.pHive/epics/ui-quality-passes/reconciliation.md`); it also holds `lane/merge-main`'s tip `d9132a9` |
| Branch tip measured | `984b312b690bd98d0a18918f0b4b1fcc0d79658a` | Tip of `feat/ui-quality-passes` when this story started; both suites below ran at it |

This story made no merge. `feat/ui-quality-passes` was cut from `f73e63a`, which already contains
`7567073` and the three contrast-port commits (through the merge `2cd5e7d`), so there was nothing
to merge and no conflict to resolve. The two commits between `f73e63a` and `984b312` add files under
`.pHive/` only (the plan and its reconciliation note); outside `.pHive/` the tree at `984b312` is the
tree at `f73e63a`. While the suites ran, the security plan audit added `0ef5b89` to
`feat/ui-quality-passes`; it too changes files under `.pHive/` only, so the code measured here is the
code at `0ef5b89`.

The commit that adds this file changes nothing outside `docs/ui-quality/` and `.pHive/`, so its code
is the code measured here. Lanes branch from it, and `984b312` is the base SHA a scorecard header
cites for the measurements in this file.

Checked at `984b312`:

- `git merge-base --is-ancestor 7567073 HEAD` exits 0. The same holds for `89f0e44`, `d8c857b`,
  `c41b5d2`, `2cd5e7d` and `d9132a9`.
- `grep -n CONTRAST_ENABLED src/contrast.ts` finds nothing (exit 1).
- `scripts/env.sh node --import tsx src/cli.ts contrast` prints the contrast usage and exits 2.

## 2. Test results

Each suite was run once at `984b312`, one after the other, through the lane wrapper
(`/pantheon/scratch/ariadne/execute/lane-env.sh ui2 …`), which runs the command through
`scripts/env.sh` in the worktree with a temp directory, an Ariadne home and a sandbox home of the
lane's own, all under `/pantheon`. For the browser suite the wrapper also holds the machine-wide
port lock, so no other lane ran the suite on ports 3301 to 3303 at the same time.

Both runs were started by this story's first builder, which stopped before committing; the unit
run went on to its end. The second builder took the results from those runs' logs and timing files
and ran neither suite again.

| Suite | Command | Tip | Exit code | Passed | Failed | Other |
|---|---|---|---|---|---|---|
| Unit and integration | `scripts/env.sh npm test` | `984b312` | 0 | 1102 | 0 | 0 cancelled, 0 skipped, 0 todo |
| Browser | `scripts/env.sh npm --prefix ui run test:e2e` | `984b312` | 0 | 275 | 0 | 0 skipped, 0 flaky, 0 not run |

Failing tests:

- `npm test`: none
- `npm --prefix ui run test:e2e`: none

The pretest and posttest host-rule checks of both suites held: for `npm test`, `check-test-env`,
`check-tmp-spill start`, `check-sandbox-home` ("sandbox-home is empty") and `check-tmp-spill check`
("no new Chromium or Playwright entries in /tmp, /var/tmp"); for the browser suite, `check-test-env`
and `check-sandbox-home` ("sandbox-home is empty").

`scripts/env.sh npm run typecheck` at the same tip: exit 0.

## 3. Suite duration and host load

Wall time is from the start of the command to its exit. For the browser suite that includes
`pretest:e2e`, the `npm ci`, the production build and the start of the standalone server that
`ui/playwright.config.ts` runs, the fixture crawl of the global setup, the 275 tests and
`posttest:e2e`. It does not include any wait for the port lock: the clock started inside the
wrapper, after the lock was held. Load is the 1-minute figure of `/proc/loadavg`, read at the start,
every 30 s, and at the end.

| Suite | Start (UTC) | End (UTC) | Wall time | Load at start | Load at end | Load during the run (sampled every 30 s) |
|---|---|---|---|---|---|---|
| Browser | 2026-12-02T00:42:07Z | 2026-12-02T00:51:30Z | **563.0 s** | **14.09** | **13.93** | mean 11.56, lowest 6.01, highest 19.42 |
| Unit and integration | 2026-12-02T00:52:04Z | 2026-12-02T02:51:52Z | 7188.1 s | 10.17 | 24.19 | mean 28.30, lowest 5.04, highest 92.47 |

**Both figures were taken under load.** The host was shared for the whole of both runs: a production
crawl was running in another worktree (`ariadne queue run --watch`, with its own headless browser),
and other teams' test, build and type-check jobs came and went. During the browser run the 1-minute
load stayed between 6 and 19.4 on 32 cores: busy, but below the figures in the plan (24 to 31 during
the architect's review, 49.8 when the plan was written). So 563.0 s is neither a quiet-host figure
nor a worst case. The unit run was taken under much heavier load: from 01:40Z on, other jobs pushed
the 1-minute load to 32 or more in 87 of its 240 samples, up to 92.47 (nearly three times the core
count), and its 7188.1 s (about two hours, `node --test` with one file at a time) is an upper
figure, not a typical one. Compare a later duration with these only together with its own load
figures.

Two things to know when the browser-suite figure is used as a baseline (the sweep's time budget in
`mobile-projects-harness` starts from it):

- The worktree was warm. `ui/node_modules` and `ui/.next` (with its build cache) were there from
  earlier use of this worktree (both created 2026-11-23), and npm's package cache was filled, so
  `npm ci` and the build were quick: `npm ci` had written `ui/node_modules/.package-lock.json` 5 s
  after the command started, and the build had written `ui/.next/BUILD_ID` 9 s after it. A fresh
  worktree pays for a full install and a cold build inside the same clock, and its figure will be
  higher by that much.
- Playwright's own summary reads `275 passed (9.4m)`; that span also covers its web-server start and
  the global setup, so the log does not split the 563 s further. The suite has one project and one
  worker, so more cores would not shorten it.

## 4. Suite slots

**Slots: 3.**

Rule: start from three, the most the port range under 3310 holds, and give up one slot if the
1-minute load at either end of the measured browser run was at or above the host's 32 cores, and one
more if a test of that run failed for a reason tied to time; neither happened (14.09 and 13.93 on 32
cores, 275 of 275 passed), so the count stays three.

With three slots and a run of about 563 s, a lane that finds every slot taken waits at most one run,
about 9.4 minutes at this load.

Slot k uses ports 3301 + 3(k − 1) to 3303 + 3(k − 1):

| Slot | Ports |
|---|---|
| 1 | 3301, 3302, 3303 |
| 2 | 3304, 3305, 3306 |
| 3 | 3307, 3308, 3309 |

The highest slot ends at 3309, under 3310, where the sandbox instances start.

Until `e2e-per-lane-ports` lands, the suite still has one set of ports and runs one at a time under
the lane wrapper's lock. Three is the number that story builds for.

## 5. Re-pinned `src/` lines

Line numbers at `984b312`. Each entry quotes the line as it stands (leading spaces kept), so
`sed -n '<line>p' <file>` prints exactly the quoted text, and a later reader can search for the text
after the line moves.

None of the cited lines moved between `7567073` and `984b312`: `src/read/scores.ts`,
`src/read/sets.ts` and `src/crawl/screenshot.ts` are byte-identical at both, and the one change in
`src/config.ts` is a comment at line 231, below the cap. Two older citations in the plan's documents
are superseded: `src/crawl/screenshot.ts:273-277` (horizontal plan, research brief) is now 275 to 279,
and `src/config.ts:66` (research brief, grill record) described a cap of 1,000,000 that no longer
exists; the cap is at line 72.

### t-048: read caches (story `perf-read-caches`)

`src/read/scores.ts:372`, the line that hashes the bytes of `scores.json` on every `loadScoresIn` call:

```ts
  const hash = sha256(bytes);
```

`src/read/sets.ts:207`, `summarizeRun`:

```ts
export function summarizeRun(root: string, id: string, run: RunRead, overlayOf?: OverlayFlowsOf): SummarizedRun {
```

`src/read/sets.ts:292`, the start of the `RunCache` block, which runs to the closing brace of
`summarized` at line 311 (a citation of `292-309` ends at the `cache.set` line):

```ts
type RunCache = Map<string, SummarizedRun | null>;
```

`src/read/sets.ts:298`:

```ts
interface Listing { cache: RunCache; overlayOf?: OverlayFlowsOf }
```

`src/read/sets.ts:300`:

```ts
function summarized(root: string, id: string, l: Listing): SummarizedRun | null {
```

`src/read/sets.ts:305`, the one call of `summarizeRun` the cache guards:

```ts
    r = summarizeRun(root, id, readRun(root, id), l.overlayOf);
```

`src/read/sets.ts:309`:

```ts
  cache.set(id, r);
```

The outline does not cite the next four lines. They are the other places in the two files that hash
whole files on a request, listed so `perf-read-caches` does not have to find them again.

`src/read/scores.ts:294`, the hash helper:

```ts
const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
```

`src/read/scores.ts:533`, each set member's `scores.json` hashed for the quantiles cache key:

```ts
    if (bytes !== null) members.push({ snapshotId: id, hash: sha256(bytes), bytes });
```

`src/read/sets.ts:244` and `src/read/sets.ts:245`, inside `summarizeRun`:

```ts
    graphHash: run.graphBytes === null ? null : sha256(run.graphBytes),
```

```ts
    scoresHash: scoresBytes === null ? null : sha256(scoresBytes),
```

### t-051: screenshot format and quality (story `perf-lossy-webp-check`)

`src/crawl/screenshot.ts:275`, the format choice:

```ts
    const format = opts.pageHeight > WEBP_MAX_PX ? 'png' : 'webp';
```

`src/crawl/screenshot.ts:277`, the `page.screenshot` call:

```ts
    const buf = await page.screenshot({
```

`src/crawl/screenshot.ts:278`:

```ts
      type: format,
```

`src/crawl/screenshot.ts:279`, the quality line:

```ts
      ...(format === 'webp' ? { quality: 100 } : {}),
```

### The per-member cap

`src/config.ts:72`:

```ts
export const MAX_HARD_MAX_STATES = 5000;
```
