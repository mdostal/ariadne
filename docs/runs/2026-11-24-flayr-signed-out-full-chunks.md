## flayr / signed-out / full mode, queued chunks (2026-11-24, 2026-11-27 and 2026-12-01)

Story `flayr-signed-out-full-chunks` (2a): unattended full-mode crawls of flayr.social signed-out, run
from the run queue by one hand-started worker on dragon, one member session (chunk) per cycle,
rotating desktop -> tablet -> mobile. Four crawl sets exist:

| Set | App version | chunk.completed (desktop, tablet, mobile) | Status |
|---|---|---|---|
| `flayr-signed-out-set-20261124T035351Z` | `vercel:dpl_BheK195T1cauiP8N3AC26cSCdKK2` (desktop also has 6 states from `dpl_7Wkj...`, see below) | 2, 2, 1 | **superseded**, kept as a record |
| `flayr-signed-out-set-20261127T121201Z` | desktop and tablet `vercel:dpl_7WkjuRE6VMWK14nmajZ4ytt9ijFJ`, mobile `vercel:dpl_DQicbAPtc2f5fTLDaTuSdnX9BSfo` | 1, 1, 1 | **stopped**: flayr redeployed mid-set |
| `flayr-signed-out-set-20261201T211509Z` | `vercel:dpl_AVNEdsRu2PbjWSLhT8xrgXLGThPj` | 1, 0, - (mobile never ran) | **stopped**: flayr redeployed mid-chunk (t-056) |
| `flayr-signed-out-set-20261201T220412Z` | `vercel:dpl_Eo9rYweY3ZzSwDNMofPn9spwdvyf` on every member (one build) | **5, 5, 5** | **done** |

**Done condition met by the 2026-12-01 set.** The story needs `chunk.completed >= 5` (or an empty
frontier) on every member of one set. `flayr-signed-out-set-20261201T220412Z` has 5 on each member,
all on one build: `crawl.flayr_chunks_completed_min_per_member` = **5** (target 5). No frontier is
empty (98, 113 and 100 states left). The earlier sets were stopped by the disk floor (2026-11-24), two
flayr redeploys between chunks (2026-11-27) and a redeploy during a chunk (2026-12-01, t-056). Every
chunk of every set was polite and safe: no risky control pressed, mutating and analytics requests
aborted, robots.txt honoured.

### The 2026-12-01 set `flayr-signed-out-set-20261201T220412Z` (done)

Job `20261201T220412Z-o9e1`, created 2026-12-01 22:04:12 UTC with the same `queue add` command as
before (`--viewports desktop,tablet,mobile --mode full --session-limit 1800 --repeat until-empty`),
run by one hand-started worker (the same `queue run --watch` command, below). 15 cycles, 0 to 14,
from 22:04 UTC to 06:15:28 UTC on 2026-12-02; cycle 14 ended with `chunk.completed` 5 on every member
and the job was then removed.

**Known gap: the job's per-cycle log is lost.** The job was removed with `ariadne queue rm` after
cycle 14, and that also deleted its queue file, its status file (`jobs/<jobId>.json`) and its
per-cycle log (`jobs/<jobId>.log`). The per-cycle `JobStatus.checkpointSec`, the start and end of each cycle, the
version probe lines, the load-wait lines and the screenshot-gap reasons are therefore not available
for this set. Everything below comes from the three member run folders (`checkpoint.json`,
`graph.json`, `screens/`), the set manifest, and the worker log `logs/queue-worker.log`, which keeps
one line per cycle start. Per-chunk times are reconstructed from each state's `discoveredAt`, and are
marked as such.

#### Done check

The story's command (its acceptance criteria), run on 2026-12-02 after the job ended:

```sh
$ /pantheon/scratch/ariadne/execute/lane-env.sh measure node -e 'const fs=require("fs");for(const f of process.argv.slice(1)){const c=JSON.parse(fs.readFileSync(f));console.log(f,c.chunk.completed,c.frontier.entries.length)}' \
    $ARIADNE_RUNS/flayr-signed-out-desktop-20261201T220418Z/checkpoint.json \
    $ARIADNE_RUNS/flayr-signed-out-tablet-20261201T223424Z/checkpoint.json \
    $ARIADNE_RUNS/flayr-signed-out-mobile-20261201T230427Z/checkpoint.json
/pantheon/code/worktrees/ariadne/lane-measure/runs/flayr-signed-out-desktop-20261201T220418Z/checkpoint.json 5 98
/pantheon/code/worktrees/ariadne/lane-measure/runs/flayr-signed-out-tablet-20261201T223424Z/checkpoint.json 5 113
/pantheon/code/worktrees/ariadne/lane-measure/runs/flayr-signed-out-mobile-20261201T230427Z/checkpoint.json 5 100
```

Every member line shows completed >= 5. Minimum across members: **5**. Target met.

#### What differed from the earlier sets

- **Code.** Cycles 0 to 10, and the first minute of cycle 11, ran on 5b35f00 (t-042/t-044: a slow
  page no longer fails the chunk; a redeploy during a chunk is caught). From 03:45:49 UTC on
  2026-12-02, cycles 11 to 14 ran on 95add09 (t-056: a page that reloads under the crawler is recorded
  and retried instead of failing the chunk, the app version is read at once, and retried or replayed
  actions are risk-checked on the live page). Crawler, queue and measure code were not changed by
  this story.
- **Config.** `"queue": { "appVersionChange": "warn" }`, the default, written out (the 2026-11-27 set
  ran with `refuse`). Under `warn` a build change is recorded (`snapshot.appVersionChanges`, the job
  log) and the chunk goes on; none was recorded in this set (below). Queue settings are not part of
  `configHash` (`8f17393046ff...` on every member). No safety or politeness setting changed.
- **`budget.hardMaxStates`** is now the default 5000 (20000 in the 2026-11-27 set); no member is near it.
- Session limit S = 1800 s, viewports, mode, lock and paths as in [Settings](#settings-the-2026-11-24-and-2026-11-27-sets).

#### Timeline (2026-12-01 to 2026-12-02, UTC)

| UTC | Event |
|---|---|
| 12-01 21:15 | Set `flayr-signed-out-set-20261201T211509Z`, job `20261201T211509Z-fff0`. Worker pid 1195351 waited 1 min for the load (34.8 > 30) |
| 21:17 | Desktop's first session failed after 1 min (7 states): `page.evaluate: Target page, context or browser has been closed`; job failed `internal`, worker stopped. Re-added with `--set`: job `20261201T211841Z-oxqu`, new worker pid 1224629 on 5b35f00 |
| 21:18 to 21:48 | oxqu cycle 0: desktop chunk 1 completed (7 -> 78 states), build `dpl_AVNEdsRu2PbjWSLhT8xrgXLGThPj`; the crawler paused 10 min for the load (42.1) |
| 21:48:49 | oxqu cycle 1: tablet, probe reads `dpl_AVNE...` |
| 21:56:42 | **flayr redeployed during the tablet chunk.** The page reloaded under the crawler onto the new build and the control lookup threw `page.evaluateHandle: Execution context was destroyed, most likely because of a navigation`; the job failed `internal` before the redeploy check ran. Tablet kept 44 states in `checkpoint.json` (no `graph.json`), `chunk.completed` 0. Filed as **triage t-056** |
| 22:04:12 | **New set `flayr-signed-out-set-20261201T220412Z`**, job `20261201T220412Z-o9e1`, same worker (pid 1224629, 5b35f00). Every member's checkpoint reads `vercel:dpl_Eo9rYweY3ZzSwDNMofPn9spwdvyf`. The `...211509Z` set, on the old build, is left as it is |
| 22:04 to 03:44 | Cycles 0 to 10 on 5b35f00. The worker paused several times for load above 30 (before cycles and inside sessions; the lines are in the lost log) |
| 12-02 03:44 | Cycle 11 (mobile) starts on 5b35f00; one new state at 03:44:51 |
| 03:45:49 | Worker stopped by SIGTERM (`queue worker: 14 cycle(s), stopped by a signal`) about a minute into cycle 11. A signal stops the session resumably: mobile kept 198 states and 95 queued. That session counts in mobile's `chunk.index`, not in `chunk.completed`. The worker was moved to **95add09** (t-056 merged) and restarted with the same command; it re-ran cycle 11 from mobile's checkpoint |
| 03:46 to 06:15:28 | Cycles 11 to 14 on 95add09: mobile, desktop, tablet, mobile. Cycle 14 ended at 06:15:28 with `chunk.completed` 5, 5, 5 |
| after 06:15 | Job removed with `ariadne queue rm` (its queue file, status file and per-cycle log went with it); the worker stopped by a signal (`4 cycle(s)` since the restart) |

Rotation stayed desktop -> tablet -> mobile under one job id throughout, including across the restart
(cycle 11 is mobile's 4th turn, cycle 14 its 5th), as the cycle numbers and each member's bursts of
new states show.

#### Per member

| Measure | desktop | tablet | mobile |
|---|---|---|---|
| Snapshot | `flayr-signed-out-desktop-20261201T220418Z` | `flayr-signed-out-tablet-20261201T223424Z` | `flayr-signed-out-mobile-20261201T230427Z` |
| App version (checkpoint and snapshot) | `vercel:dpl_Eo9rYweY3ZzSwDNMofPn9spwdvyf` | same | same |
| `snapshot.appVersionChanges` | none | none | none |
| chunk.completed / sessions (chunk.index) | 5 / 5 | 5 / 5 | 5 / 6 (one session cut by the SIGTERM) |
| States / edges | 216 / 2925 | 235 / 2488 | 253 / 3312 |
| Distinct routes / max depth | 112 / 7 | 106 / 7 | 118 / 7 |
| Frontier (entries) | 98 | 113 | 100 |
| Coverage complete / partial / unexplored | 94 / 24 / 98 | 109 / 13 / 113 | 137 / 16 / 100 |
| totals.timeSec (crawl time, all sessions) | 7511 | 5797 | 6557 |
| Last chunk: start / `chunk.usage.timeSec` / new states | 04:15:58 / 1634.1 / 35 | 04:59:08 / 327.9 / 2 | 05:45:24 / 522.8 / 29 |
| Wall minus crawl time (load pauses, about) | 1489 s (5 x 1800 - 7511) | 3203 s | about 2500 s (5 x 1800 + the 1-min cut session - 6557) |
| Actions performed / failed / replays | 1057 / 90 / 1080 | 919 / 64 / 795 | 1033 / 97 / 763 |
| Unreachable states / near-duplicate merges / budget skips | 16 / 66 / 349 | 13 / 98 / 213 | 21 / 158 / 142 |
| stats.pageTimeouts | 1 (screenshot, `/docs/ai-assistants.md`, 22:29:43; state kept, job went on) | 0 | 0 |
| stats.pageReloads / givenUpStates | 0 / 0 (fields absent) | 0 / 0 | 0 / 0 |
| Blocked edges by risk (not activated) | destructive 275, outbound 147, form-submit 8, session 0, download 0, robots 5, excluded 14 | destructive 230, outbound 191, form-submit 12, session 0, download 0, robots 39, excluded 8 | destructive 208, outbound 252, form-submit 17, session 0, download 0, robots 25, excluded 7 |
| Activated edges with risk destructive / form-submit / session / download | 0 | 0 | 0 |
| Activated `outbound` edges | 14 (all `/llms.txt`, `note: new-tab`) | 8 (same) | 7 (same) |
| stats.blockedRequests | 6483 | 5899 | 7397 |
| robots | 200, honoured, `disallowedHits` 0 | same | same |
| Screenshots (states with an image) | 174 of 216 | 165 of 235 | 191 of 253 |
| `screens/` size | 114.0 MB (108.7 MiB) | 90.5 MB (86.3 MiB) | 75.7 MB (72.2 MiB) |
| graph.json / checkpoint.json / graph.sqlite | 14.1 / 8.6 / 8.1 MB | 14.1 / 8.5 / 7.9 MB | 14.4 / 8.8 / 8.2 MB |
| Run folder | 144.9 MB | 121.2 MB | 107.2 MB |
| stats.screenshotSec / stats.checkpointSec total | 186.5 / 4.33 | 89.8 / 7.06 | 73.6 / 30.63 |

Coverage by the one rule, as above: depthCapped is false on every state, and the unexplored states are
exactly the frontier on every member. `stats.pageReloads`, `pageReloadLog` and `givenUpStates` are
written only once a page reloads under the crawler or a state is given up, so their absence means
zero. The activated `outbound` edges are the `/llms.txt` link, which opens a new tab; it is not a
risky kind. The screenshot-gap reasons were in the lost log.

#### Per chunk (reconstructed)

From each state's `discoveredAt` (first and last new state of each burst) and the worker log's cycle
lines; only the last chunk of each member has its exact `chunk.usage`. A window is when new states
appeared, not the session's start and end, and it cannot separate a load pause from slow crawling.

| Cycle | Member | Session | Code | New states appeared (UTC) | New states | States after | completed after |
|---|---|---|---|---|---|---|---|
| 0 | desktop | 1 | 5b35f00 | 22:04:25 to 22:33:54 | 76 | 76 | 1 |
| 1 | tablet | 1 | 5b35f00 | 22:34:29 to 23:04:22 | 143 | 143 | 1 |
| 2 | mobile | 1 | 5b35f00 | 23:04:32 to 23:34:23 | 128 | 128 | 1 |
| 3 | desktop | 2 | 5b35f00 | 23:35:30 to 00:01:52 | 57 | 133 | 2 |
| 4 | tablet | 2 | 5b35f00 | 00:04:55 to 00:34:32 | 46 | 189 | 2 |
| 5 | mobile | 2 | 5b35f00 | 00:35:53 to 01:04:18 | 63 | 191 | 2 |
| 6 | desktop | 3 | 5b35f00 | 01:05:23 to 01:33:06 | 42 | 175 | 3 |
| 7 | tablet | 3 | 5b35f00 | 01:35:09 to 01:38:26, then 01:54:04 to 02:04:07 | 27 | 216 | 3 |
| 8 | mobile | 3 | 5b35f00 | 02:11:29 to 02:17:18 | 6 | 197 | 3 |
| 9 | desktop | 4 | 5b35f00 | 02:46:05 to 02:53:43 | 6 | 181 | 4 |
| 10 | tablet | 4 | 5b35f00 | 03:17:36 to 03:35:28 | 17 | 233 | 4 |
| 11 | mobile | 4 | 5b35f00 | 03:44:51 (stopped by SIGTERM 03:45:49) | 1 | 198 | 3 (cut, not counted) |
| 11 | mobile | 5 | 95add09 | 03:46:32 to 04:11:51 | 26 | 224 | 4 |
| 12 | desktop | 5 | 95add09 | 04:16:27 to 04:40:11 (session from 04:15:58, 1634.1 crawl s) | 35 | 216 | 5 |
| 13 | tablet | 5 | 95add09 | 05:16:26 (and one at 04:59:21; session from 04:59:08, 327.9 crawl s) | 2 | 235 | 5 |
| 14 | mobile | 6 | 95add09 | 05:50:42 to 06:05:52 (session from 05:45:24 to 06:15:28, 522.8 crawl s) | 29 | 253 | 5 |

Cycles 8, 9 and 13 added few states. Tablet's last chunk crawled 328 s of its 1800 s, the rest load
pauses; the crawl times of cycles 8 and 9 went with the lost log. New states per chunk fall from 76 to 143 in the first round to 2 to 35 in
the last, as the frontier moves to deeper, lower-priority states (depth 7 at the end).

#### R3: checkpoint cost (this set)

The run doc's ratio is a chunk's checkpoint seconds (`JobStatus.checkpointSec`, the cycle's delta of
the member's `stats.checkpointSec`) over its crawl time (`chunk.usage.timeSec`). The per-cycle
`JobStatus.checkpointSec` went with the removed job, so the per-chunk ratio cannot be read for this
set. What the run folders give:

| Member | stats.checkpointSec (all sessions) | totals.timeSec | Member ratio | Last chunk, worst case (all checkpoint time in it) |
|---|---|---|---|---|
| desktop | 4.332 | 7511 | 0.0006 | 4.332 / 1634.1 = 0.0027 |
| tablet | 7.056 | 5797 | 0.0012 | 7.056 / 327.9 = 0.0215 |
| mobile | 30.631 | 6557 | 0.0047 | 30.631 / 522.8 = **0.0586** |

Each member's ratio over all its chunks is at most 0.0047, and even the worst-case bound on each last
chunk, which charges the member's whole checkpoint time to that one chunk, stays below 0.10 (0.0586).
The final checkpoint write of each member took 0.22 s (desktop), 0.21 s (tablet) and 0.11 s (mobile)
(`graph.json` minus `checkpoint.json` `checkpointSec`), at 8.5 to 8.8 MB and 216 to 253 states. R3 is **not** triggered and `frontier-only-checkpoint` is not
filed. Mobile's 30.6 s total is 4 to 7 times the others' (it had the SIGTERM cut and one extra
session, and dragon's load was high); its spread over chunks is unknown. Re-check the ratio per chunk,
from `JobStatus`, before removing the next job, and when a member passes about 1000 states.

#### Safety evidence (this set)

From each member's final `graph.json` (rewritten at the end of every chunk, so it covers all of them):
no edge with risk destructive, form-submit, session or download has `activated: true`;
`stats.blockedRequests` is 6483, 5899 and 7397 (above 0; per-chunk values were in the lost log);
`Snapshot.robots` is `{ fetched: true, status: 200, optOut: false, disallowedHits: 0 }` on every member,
matching the config. Signed-out only: no sign-in, no credentials, no form submitted. On 95add09,
retried and replayed actions were also risk-checked on the live page (t-056).

#### Pre-flight and tests

The fixture safety and queue suites passed before the first job (2026-11-24, above). After the set,
the full suite (`node --import tsx --test --test-concurrency=1 'test/**/*.test.ts'`, all 71 files) was
run on 95add09 in the lane, through `lane-env.sh measure` with the lane's own lock (never the machine
lock): **1136 tests, 1136 passed, 0 failed**. It ran in two parts: the `npm test` run reached its
1-hour background limit after 19 files (341 passed, 0 failed, the other 52 files cancelled by the
kill), and those 52 files were run again on their own (795 passed, 0 failed). Three other lanes were
running their suites at the same time, which is why it was slow.

#### Storage

The set's run folders take 373 MB (screenshots 280 MB); the failed `...211509Z` set takes 86 MB
(desktop 70 MB, tablet 16 MB). All under `ARIADNE_RUNS` (the lane worktree's git-ignored `runs/`) and
`ARIADNE_HOME` (`/pantheon/scratch/ariadne/lanes/measure/home`). `/pantheon` had 34 GB free afterwards.
No screenshot, graph or checkpoint is committed.

### Settings (the 2026-11-24 and 2026-11-27 sets)

The 2026-12-01 sets used the same settings, except as listed [above](#what-differed-from-the-earlier-sets).

- Viewports: desktop 1440x900, tablet 768x1024 (touch), mobile 390x844 (touch); mode `full`.
- **Session limit S = 1800 s.** The 2026-11-22 runs took about 15 s of crawl time per state at every
  viewport, and `--session-limit` is wall time, so 1800 s is a 30-minute chunk of about 100 to 150
  new states while the frontier is wide. That is the low end of the story's 30 to 60 minutes, so that
  15 chunks (5 per member) fit about 8 hours. It was never changed.
- Config `configs/flayr-signed-out.json`: actionDelayMs 1000, maxLoadAvg 30, loadWaitSec 60,
  blockMutatingRequests true, respectRobots true (no opt-out), excludeRoutes `^/api/`, `^/sign-out`,
  perRouteCap 6, maxActionsPerState 60. In full mode maxStates, maxDepth and timeLimitSec do not cap;
  `budget.hardMaxStates` is the default 20000; `queue.minFreeBytes` is the default 10 GiB.
- **One config change, for the 2026-11-27 set:** `"queue": { "appVersionChange": "refuse" }` (default
  `warn`). A chunk whose member's app version differs from its previous chunk is then refused before
  it crawls, so a redeploy can never mix two builds into one snapshot. Queue settings are not part of
  `configHash`. No safety or politeness setting changed.
- Lock and paths: `ARIADNE_LOCK=/pantheon/shared/ariadne/home/crawl.lock` (the machine-wide crawl lock;
  while a cycle ran it named only the worker's pid), `ARIADNE_RUNS` = the lane worktree's `runs/`,
  `ARIADNE_HOME` = `/pantheon/scratch/ariadne/lanes/measure/home`. Every command ran through
  `/pantheon/scratch/ariadne/execute/lane-env.sh measure`, which calls `scripts/env.sh`.

### Commands

```sh
export ARIADNE_LOCK=/pantheon/shared/ariadne/home/crawl.lock ARIADNE_RUNS=/pantheon/code/worktrees/ariadne/lane-measure/runs
L=/pantheon/scratch/ariadne/execute/lane-env.sh
# pre-flight (2026-11-24, passed: 69 tests, 0 failed)
$L measure node --import tsx --test --test-concurrency=1 test/crawler.test.ts test/modes.test.ts test/queue.test.ts
# a new set (prints {"ok":true,"jobId":...}; set.json lists 3 pending members)
$L measure node bin/ariadne.js queue add --config configs/flayr-signed-out.json --viewports desktop,tablet,mobile \
  --mode full --session-limit 1800 --repeat until-empty --json
# continue a set (after a failed job)
$L measure node bin/ariadne.js queue add --config configs/flayr-signed-out.json --set <setId> \
  --mode full --session-limit 1800 --repeat until-empty --json
# the one worker, started by hand, detached
setsid nohup $L measure node bin/ariadne.js queue run --watch \
  >> /pantheon/scratch/ariadne/lanes/measure/home/logs/queue-worker.log 2>&1 < /dev/null &
# stop: `jobs cancel -- <jobId>` for a running job; the idle worker by SIGTERM to its own pid
```

### Timeline (2026-11-24 and 2026-11-27)

| UTC | Event |
|---|---|
| 11-24 03:53 | Set `...20261124T035351Z` created, job `20261124T035351Z-4bux`; worker pid 1246038 started 03:54:20 |
| 11-24 04:08 | t-042 (1st): `page.goto` timeout ended desktop's first session; job failed `internal`. Re-added with `--set`: job `20261124T040943Z-zz5k` |
| 11-24 04:09 to 06:53 | 5 chunks completed (desktop 2, tablet 2, mobile 1) |
| 11-24 06:53 | Disk floor: `/pantheon` below 10 GiB (other writers; this crawl used 282 MB). Job failed `internal: disk floor`. The floor was not lowered |
| 11-24 06:53 to 11:23 | Free space polled for a resume at > 10.5 GiB; peak 10.37 GiB. Worker stopped (SIGTERM to its pid) 11:23 |
| 11-27 12:01 | Free space 13.4 GiB. Set `...20261124T035351Z` resumed (job `20261127T120124Z-ofkt`, worker pid 2307384). The probe read a **new app version** for desktop: `dpl_BheK...` -> `dpl_7WkjuRE6VMWK14nmajZ4ytt9ijFJ`; with `appVersionChange` `warn` the chunk ran |
| 11-27 12:11 | Job cancelled (`jobs cancel`) so the set would not mix builds. Desktop had added 6 states on the new build (147 -> 153), `chunk.completed` unchanged at 2. The old set is **superseded** and kept as a record; its desktop snapshot mixes 147 old-build and 6 new-build states |
| 11-27 12:12 | Config set to `appVersionChange: refuse`. **New set `flayr-signed-out-set-20261127T121201Z`**, job `20261127T121201Z-i2ip` |
| 11-27 12:30 | t-042 (2nd): the same `page.goto` timeout ended desktop's first session; job failed. Re-added once with `--set`: job `20261127T123046Z-irtn` |
| 11-27 12:30 to 14:01 | 3 chunks completed (desktop, tablet, mobile: 1 each) |
| 11-27 13:01 to 13:31 | **flayr redeployed** to `vercel:dpl_DQicbAPtc2f5fTLDaTuSdnX9BSfo` (the probe read `dpl_7Wkj...` at 13:00:55 for tablet and `dpl_DQic...` at 13:30:59 for mobile) |
| 11-27 14:01 | Desktop's second chunk **refused** before it ran (`stale-graph`: `dpl_7Wkj...` -> `dpl_DQic...`). Job failed; worker stopped (SIGTERM to its pid 2307384) 14:02 |

### 2026-11-27 set `flayr-signed-out-set-20261127T121201Z`, per member

| Measure | desktop | tablet | mobile |
|---|---|---|---|
| Snapshot | `flayr-signed-out-desktop-20261127T121206Z` | `flayr-signed-out-tablet-20261127T130055Z` | `flayr-signed-out-mobile-20261127T133059Z` |
| App version | `dpl_7WkjuRE6VMWK14nmajZ4ytt9ijFJ` (single build) | `dpl_7WkjuRE6VMWK14nmajZ4ytt9ijFJ` recorded; **may mix builds**: its only chunk (13:00:55 to 13:30:55) spans the redeploy | `dpl_DQicbAPtc2f5fTLDaTuSdnX9BSfo` (single build) |
| chunk.completed / sessions (chunk.index) | 1 / 2 | 1 / 1 | 1 / 1 |
| States / edges | 132 / 1338 | 139 / 944 | 149 / 987 |
| Distinct routes / max depth | 87 / 4 | 86 / 3 | 90 / 4 |
| Frontier (entries) | 86 | 91 | 94 |
| Coverage complete / partial / unexplored | 35 / 11 / 86 | 43 / 5 / 91 | 51 / 4 / 94 |
| elapsedSec (crawl time) | 2217 | 1800 | 1741 |
| Actions performed / failed / replays | 400 / 45 / 92 | 344 / 42 / 22 | 315 / 45 / 26 |
| Unreachable states / near-duplicate merges | 2 / 10 | 5 / 62 | 9 / 21 |
| Blocked edges by risk (not activated) | destructive 104, outbound 84, form-submit 6, session 0, download 0, robots 35, excluded 3 | destructive 66, outbound 90, form-submit 4, session 0, download 0, robots 20, excluded 1 | destructive 66, outbound 90, form-submit 4, session 0, download 0, robots 22, excluded 0 |
| Activated edges with risk destructive / form-submit / session / download | 0 | 0 | 0 |
| stats.blockedRequests | 2886 | 2863 | 2892 |
| robots | 200, honoured, `disallowedHits` 0 | same | same |
| Screenshots (states with an image) | 121 of 132 | 118 of 139 | 123 of 149 |
| Screenshot gaps (logged reasons) | 8 masked element or document changed, 2 `page.screenshot` 30 s timeout, 1 frame set changed | 19 masked/document changed, 2 frame set | 24 masked/document changed, 2 frame set |
| `screens/` size | 76.9 MB (73.4 MiB) | 70.2 MB (67.0 MiB) | 40.1 MB (38.2 MiB) |
| graph.json / checkpoint.json | 7.5 MB / 4.6 MB | 8.3 MB / 5.0 MB | 8.3 MB / 5.0 MB |
| screenshotSec / stats.checkpointSec total | 122.3 / 1.10 | 37.5 / 1.26 | 35.5 / 1.71 |

Coverage uses the one rule: unexplored = !explored; partial = explored && (actionsCapped > 0 ||
depthCapped); complete = explored && actionsCapped == 0 && !depthCapped. depthCapped is false on every
state of both sets (full mode), and the unexplored states are exactly the frontier.

Per chunk (times UTC; wall = probe + session; time = `chunk.usage.timeSec`, load pauses excluded;
checkpointSec = `JobStatus.checkpointSec`, the cycle's delta of the member's `stats.checkpointSec`):

| Job / cycle | Member | Session | Start | End | Wall s | Crawl s | New states | States after | Frontier after | completed after | checkpointSec | ratio | blockedRequests after |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| i2ip / 0 | desktop | 1 | 12:12:03 | 12:30:04 | 1081 | 837 | 62 | 62 | 45 | 0 (t-042 error, not counted) | 0.328 | 0.0004 | n/a (no graph.json on error) |
| irtn / 0 | desktop | 2 | 12:30:48 | 13:00:52 | 1804 | 1380 | 70 | 132 | 86 | 1 | 0.774 | 0.0006 | 2886 |
| irtn / 1 | tablet | 1 | 13:00:52 | 13:30:56 | 1804 | 1800 | 139 | 139 | 91 | 1 | 1.261 | 0.0007 | 2863 |
| irtn / 2 | mobile | 1 | 13:30:56 | 14:01:01 | 1805 | 1741 | 149 | 149 | 94 | 1 | 1.705 | 0.0010 | 2892 |
| irtn / 3 | desktop | - | 14:01:01 | 14:01:04 | 3 | - | refused (app version changed) | 132 | 86 | 1 | - | - | - |

Load: the crawler paused 4 min in desktop's first session, 7 min in its second (load 30.6 to 25.2) and
1 min in mobile's; no cycle waited for the load before starting, and there was no stall or backoff.

### Superseded set `flayr-signed-out-set-20261124T035351Z` (2026-11-24, record)

Kept intact as a record of the `dpl_BheK195T1cauiP8N3AC26cSCdKK2` build; not to be resumed, since flayr
has been redeployed twice since. Its desktop snapshot also holds 6 states crawled on
`dpl_7WkjuRE6VMWK14nmajZ4ytt9ijFJ` during the cancelled 2026-11-27 12:01 session (its
`snapshot.appVersion` still reads `dpl_BheK...`); tablet and mobile are single-build.

| Measure | desktop | tablet | mobile |
|---|---|---|---|
| Snapshot | `flayr-signed-out-desktop-20261124T035424Z` | `flayr-signed-out-tablet-20261124T043952Z` | `flayr-signed-out-mobile-20261124T050958Z` |
| chunk.completed / sessions | 2 / 4 | 2 / 2 | 1 / 1 |
| States / edges | 153 / 2141 (147 / 1964 before 11-27) | 156 / 1153 | 122 / 784 |
| Frontier | 63 | 77 | 76 |
| Coverage complete / partial / unexplored | 71 / 19 / 63 | 75 / 4 / 77 | 43 / 3 / 76 |
| Blocked edges by risk | destructive 196, outbound 130, form-submit 5, robots 18, excluded 8 | destructive 70, outbound 104, form-submit 3, robots 9, excluded 2 | destructive 38, outbound 81, form-submit 3, robots 9, excluded 1 |
| Activated risky edges | 0 | 0 | 0 |
| stats.blockedRequests | 4517 | 3583 | 2748 |
| Screenshots | 124 of 153 | 120 of 156 | 102 of 122 |
| `screens/` size | 95.4 MB | 79.1 MB | 54.2 MB |

Its chunks (2026-11-24; session 1 of desktop ended in t-042):

| Job / cycle | Member | Session | Start | End | Wall s | Crawl s | New states | States after | Frontier after | completed after | checkpointSec | ratio | blockedRequests after |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 4bux / 0 | desktop | 1 | 03:54:21 | 04:08:40 | 859 | 856 | 45 | 45 | 32 | 0 (error) | 1.241 (cumulative) | 0.0015 | 1073 |
| zz5k / 0 | desktop | 2 | 04:09:44 | 04:39:48 | 1804 | 1560 | 71 | 116 | 73 | 1 | 0.771 | 0.0005 | 2921 |
| zz5k / 1 | tablet | 1 | 04:39:48 | 05:09:55 | 1806 | 1503 | 109 | 109 | 75 | 1 | 1.262 | 0.0008 | 2141 |
| zz5k / 2 | mobile | 1 | 05:09:55 | 05:40:01 | 1806 | 1800 | 122 | 122 | 76 | 1 | 1.182 | 0.0007 | 2748 |
| zz5k / 3 | desktop | 3 | 05:40:01 | 06:10:10 | 1809 | 1630 | 31 | 147 | 62 | 2 | 1.611 | 0.0010 | 4219 |
| zz5k / 4 | tablet | 2 | 06:23:10 | 06:53:41 | 1830 | 1080 | 47 | 156 | 77 | 2 | 13.818 | **0.0128** | 3583 |
| ofkt / 0 (11-27) | desktop | 4 | 12:01:25 | 12:11:37 | 612 | 606 | 6 | 153 | 63 | 2 (cancelled, not counted) | - | - | 4517 |

On 2026-11-24 the worker waited 13 min for the load before cycle 4, and the crawler paused 2 to 12 min
inside four sessions (load up to 58).

### R3: checkpoint cost (2026-11-24 and 2026-11-27)

Max checkpointSec / timeSec over every completed chunk of both sets: **0.0128** (2026-11-24 tablet,
while dragon's load was 45 to 58). Every other chunk is 0.0004 to 0.0010, with checkpoints of 4 to 6 MB
at 120 to 160 states. That is far below 0.10, so the frontier-only checkpoint step is **not** filed (no
`frontier-only-checkpoint.yaml`). Re-check the ratio when a member passes about 1000 states. For the 2026-12-01 set see
[its R3 section](#r3-checkpoint-cost-this-set).

### Safety evidence (2026-11-24 and 2026-11-27)

From each member's `graph.json` (rewritten at the end of every chunk, so the final graph covers all its
chunks), in both sets: no edge with risk destructive, form-submit, session or download has
`activated: true`; `stats.blockedRequests` is above 0 after every chunk and rises with each one;
`Snapshot.robots` is `{ fetched: true, status: 200, optOut: false, disallowedHits: 0 }`, matching the
config (honoured, no opt-out). No sign-in, no form submitted. The pre-flight suites (risky controls
unpressed, only GET requests reach the fixture server, one lock owner per queue cycle) passed before
the first job was enqueued.

### Unexpected

1. **t-042, twice: a navigation timeout fails the job.** On 2026-11-24 04:08 and 2026-11-27 12:30,
   both on desktop and in the same sequence: a 30 s `page.screenshot` timeout on
   `/docs/ai-assistants.md` (plain text, 183 KB, 54,566 px tall), then `reach()` went back to
   `/docs/ai-assistants` and `page.goto` timed out (30 s). `reach()` rethrows any error that is not a
   blocked navigation, so the member session ended as an error and the queue failed the job `internal`.
   Each time the set was re-added once with `--set`, and the resumed session explored the same state at
   once (the `.md` state was already known, so its link became an inferred edge). It looks
   deterministic on a first desktop visit to that page, not transient.
2. **flayr redeploys.** `dpl_71J1...` and `dpl_AswZ...` (11-22), `dpl_BheK...` (11-24),
   `dpl_7Wkj...` (11-27 before 12:01) and `dpl_DQic...` (11-27 13:01 to 13:31). Five chunks per member on one
   build take about 8 hours. At this deploy rate, a set will rarely see every member reach 5 chunks on
   one build. `appVersionChange: refuse` keeps each snapshot single-build. A version change *during*
   a chunk is not detected: the version is read once, before each chunk. That is how the current
   tablet member may mix builds.
3. **Disk floor** (2026-11-24): the free-space guard stopped the job resumably, as designed.
4. **The low disk also failed a queue test** (2026-11-24, `npm test` 851 of 852): the queue tests used
   the real free-space reader under `TMPDIR` on `/pantheon`. Fixed on the epic branch in a27d399, which
   is not in this lane.
5. **Checkpoint time spike** under high load (13.8 s in one 2026-11-24 chunk); still well under 10%.

### Comparison with 2026-11-22 (bounded, 30 min per member)

| Member | 2026-11-22 states / edges (crawl s) | 2026-11-27 set states / edges (crawl s) | Explored then / now | blockedRequests then / now | Screenshots then / now |
|---|---|---|---|---|---|
| desktop | 115 / 1042 (1800) | 132 / 1338 (2217) | 34 / 46 | 2423 / 2886 | 107 of 115 / 121 of 132 |
| tablet | 122 / 1163 (1800) | 139 / 944 (1800) | 46 / 48 | 2463 / 2863 | 101 of 122 / 118 of 139 |
| mobile | 119 / 1044 (1800) | 149 / 987 (1741) | 42 / 55 | 2451 / 2892 | 96 of 119 / 123 of 149 |

At the same crawl time, the first full-mode chunk records more states than the bounded run: tablet
+14%, mobile +25% (desktop +15%, with 23% more crawl time). Full mode explores in priority order with a depth penalty instead of bounded BFS with maxStates 150, and
records fewer edges on tablet and mobile, because fewer link targets are known yet to infer edges from.
Blocked requests per action are 7 to 9, against about 6 then. The blocked-edge kinds are the same as
then. More robots-blocked edges were recorded (desktop 35 against 18), from links into robots-disallowed app routes. The
app version differs from 2026-11-22 in every set.

### What finishing needs (written 2026-11-27)

Done since: the 2026-12-01 set ran 5 chunks per member on one build, in a deploy-quiet window, with
t-042 fixed (5b35f00) and t-056 fixed during the run (95add09).

The story's done condition needs 5 chunks on every member of one single-build set, about 15 chunks
(7.5 h plus load waits) with no flayr deploy in between, and t-042 fixed or tolerated. Options for
the coordinator: run in a deploy-quiet window (a new set; the current one is pinned to
`dpl_7Wkj...` on desktop and tablet and cannot continue on `dpl_DQic...` under `refuse`), or decide
how Epic 2 should treat a redeploy (for example one set per build, accepting fewer chunks). Neither set
should be resumed as is.

### Storage and host rule

Run directories, logs and queue/job files are under `/pantheon`: runs in the lane worktree's `runs/`
(git-ignored), queue files, job status and job logs, and the worker log `logs/queue-worker.log`, under
`ARIADNE_HOME`. The two sets take 284 MB (2026-11-24) and 239 MB (2026-11-27), mostly screenshots.
No screenshot, graph or checkpoint is committed. After each crawl the lane sandbox home's
`.local/share/pki` and `.config/pulse/cookie` were removed (triage t-025).
