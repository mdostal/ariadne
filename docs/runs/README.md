# Run summaries

One file per snapshot, written by `ariadne summarize` (or `ariadne digest --md`). The graphs themselves (`graph.json` and
`graph.sqlite`) and the screenshots stay in `runs/` on dragon and are not committed. Since 2026-11-22
each summary ends with a hand-appended "Timings and storage" table (sessions, crawl and wall time,
load pauses, screenshot and checkpoint time, blocked edges by kind, size of `screens/`).

| Date | Target | Role | Viewport | States | Edges | Status | Summary |
|---|---|---|---|---|---|---|---|
| 2026-11-17 | flayr.social | signed-out | desktop 1280x800 | 104 | 1171 | budget-exhausted (30 min) | [desktop](2026-11-17-flayr-signed-out-desktop.md) |
| 2026-11-17 | flayr.social | signed-out | phone 390x844 | 113 | 1110 | budget-exhausted (30 min) | [phone](2026-11-17-flayr-signed-out-phone.md) |
| 2026-11-22 | flayr.social | signed-out | desktop 1440x900 | 115 | 1042 | budget-exhausted (30 min) | [desktop](2026-11-22-flayr-signed-out-desktop.md) |
| 2026-11-22 | flayr.social | signed-out | tablet 768x1024 | 122 | 1163 | budget-exhausted (30 min) | [tablet](2026-11-22-flayr-signed-out-tablet.md) |
| 2026-11-22 | flayr.social | signed-out | mobile 390x844 | 119 | 1044 | budget-exhausted (30 min) | [mobile](2026-11-22-flayr-signed-out-mobile.md) |
| 2026-11-24 | flayr.social | signed-out | desktop 1280x800 | 33 | 298 | budget-exhausted (8 min, depth 2; Measure validation) | [measures + contrast](2026-11-24-flayr-signed-out-desktop-measures.md) |
| 2026-11-24 | flayr.social | signed-out | desktop, tablet, mobile (full mode, queued) | 153, 156, 122 | 2141, 1153, 784 | superseded (disk floor, then a redeploy); chunks 2, 2, 1 | [full chunks](2026-11-24-flayr-signed-out-full-chunks.md) |
| 2026-11-27 | flayr.social | signed-out | desktop, tablet, mobile (full mode, queued) | 132, 139, 149 | 1338, 944, 987 | stopped: flayr redeployed mid-set; chunks 1, 1, 1 | [full chunks](2026-11-24-flayr-signed-out-full-chunks.md) |
| 2026-12-01 | flayr.social | signed-out | desktop, tablet, mobile (full mode, queued) | 216, 235, 253 | 2925, 2488, 3312 | done: chunks 5, 5, 5 on one build (frontier 98, 113, 100 left) | [full chunks](2026-11-24-flayr-signed-out-full-chunks.md) |
| 2026-12-02 | Ariadne UI (look instance, 127.0.0.1:3390) | local | desktop 1440x900, tablet 768x1024, mobile 390x844 | 30 each | 332 each | budget-exhausted (30 states; 8 of 15 route views) | [self-crawl](2026-12-02-ariadne-ui-sandbox.md) |
| 2026-12-03 | flayr pinned preview (PR #4983, `a0bafa47`) | signed-out | desktop (full, queued, 300 s) | 14 | 23 | interrupted: session limit (proof run) | [pin proof](2026-12-03-flayr-pin-proof.md) |
| 2026-12-03 | flayr pinned preview (PR #4983, `a0bafa47`) | trial (signed in, Clerk dev test user) | desktop (full, queued, 300 s) | 10 | 15 | interrupted: session limit (proof run) | [pin proof](2026-12-03-flayr-pin-proof.md) |

## Notes on the first flayr runs (2026-11-17)

- **App version:** `vercel:dpl_99yM7Wv796UTnSXoMqimhbS9CGE4` for both runs.
- **Coverage:** each run used its 30-minute budget. The start page and every depth-1 page (the
  marketing site, pricing, case studies, roadmap, help, docs, legal) were fully explored, and so
  were about half of the depth-2 pages (desktop 23 of 53, phone 31 of 59). No depth-3 state was
  explored. Unexplored states are still recorded with all their controls; only their outgoing
  actions were not tried. A longer budget would finish the help center.
- **Heaviest screens:** the help center dominates. `/help/features/connect-accounts` has 277
  controls in both viewports, most of them hidden (collapsed per-platform sections), and
  `/help/features` has 221. The home page has 98 to 136 controls depending on carousel and menu state.
- **Safety:** about 200 edges per run were mapped and never pressed. These include "Submit a
  video" (Embers), mailto links, outbound "See it live on LinkedIn/YouTube" links and auth links.
  Each run aborted about 2,000 requests (analytics plus every non-GET request). No form was
  submitted and no sign-in was attempted.
- **Known noise, to tune in the flayr config next time:**
  - Carousel buttons ("Previous/Next slide of X's post") are blocked by the conservative `post`
    verb rule. An `allowPatterns` entry such as `^(previous|next) slide of` would let the crawler
    follow them.
  - The rotating home-page carousels create extra home-page states (2 on desktop, 3 on phone). An
    `ignoreSelectors` entry for the carousel region would fold them into one.
  - A few help-center states were "lost" mid-exploration: after an action, the crawler could not
    get back to the same signature, so it stopped exploring that state. This is likely rotating or
    lazily rendered content, not yet diagnosed.

## Notes on the first 3-viewport crawl set (2026-11-22)

Set `flayr-signed-out-set-20261122T165210Z`, members desktop, tablet and mobile, all
`budget-exhausted` (30 minutes of crawl time each), set status `complete`. Same budget as
2026-11-17 (maxStates 150, maxDepth 5, timeLimitSec 1800, perRouteCap 6); the carousel tuning
above was deliberately not applied, so the counts compare like for like.

- **robots.txt: honoured.** `https://flayr.social/robots.txt` answered 200. It allows `/` and the
  marketing pages and disallows only app routes (`/api/`, `/dashboard/`, `/settings/`, `/create/`,
  `/voice/`, `/workflows/`, `/inbox/` and 18 more), none of which the 2026-11-17 runs explored.
  So `safety.respectRobots` stays `true` with no opt-out reason; `Snapshot.robots` is
  `{ fetched: true, status: 200, optOut: false, disallowedHits: 0 }` in every member. Links from
  help pages into the app (`/create/chat`, `/voice/train`, `/settings/integrations`) are now
  recorded as `robots` blocked edges (desktop 18, tablet 10, mobile 6), and `/api/docs/spec` as an
  `excluded` edge (1 to 2). No navigation had to be aborted (`disallowedHits` 0).
- **App version changed mid-set.** Desktop ran on `vercel:dpl_71J1zMmb3AtkrVKJnPtQx2hEqrYD`,
  tablet and mobile on `vercel:dpl_AswZqGykJVJo6pU3Tb8TTp5b1QXo`. flayr was redeployed between
  16:52 and 17:52 UTC, which is inside the desktop member's own window (16:52 to 17:52), and
  `appVersion` is read only once, at a fresh start. So desktop's recorded version is the build it
  started on, and its later states may come from the new build: **desktop may mix both builds.**
  The member was not re-run (that would have broken the one-set run); compare desktop with
  tablet/mobile with that in mind.
- **Comparison with 2026-11-17 (F5, 25% rule).** No class dropped:

  | Class | 2026-11-17 | 2026-11-22 | Change | Edges then / now |
  |---|---|---|---|---|
  | desktop | 104 (1280x800) | 115 (1440x900) | +10.6% | 1171 / 1042 |
  | mobile | 113 (phone 390x844) | 119 (390x844) | +5.3% | 1110 / 1044 |
  | tablet | none | 122 (768x1024) | new | - / 1163 |

  Edges fell 6 to 11% for three reasons: links into robots-disallowed and excluded routes are now
  single blocked edges instead of followed or inferred link edges; plain-text pages (`/llms-full.txt`,
  `/help/*.md`: 12 desktop, 7 tablet, 6 mobile states) carry no controls; and fewer edges are
  inferred from known link targets (desktop 649, was 776). States explored fully: desktop 34 (was 37), mobile 42 (was 44).
  Requests blocked: desktop 2423 (was 2218), mobile 2451 (was 1863), about 6 per action (was 5.4 to
  5.9), in line with more actions and the new request blocks; nothing unusual.
- **Screenshots.** 107 of 115, 101 of 122 and 96 of 119 states have an image. The others failed
  closed, as designed. The logged reasons: 47 "a masked element or its document changed during the
  capture" (desktop 7, tablet 19, mobile 21), 4 "the frame set changed during the capture" (tablet 2,
  mobile 2) and 1 `page.screenshot` 30 s timeout (desktop). All 8 desktop gaps are on `/docs` and
  `/developers`.
  `/sign-in` has Clerk's hidden password field; it is painted over in every member's image.
  `screens/` takes 76.5 MiB (desktop), 59.0 MiB (tablet) and 46.7 MiB (mobile).
- **Timings for the 2a chunk budgets.** About 15 s of crawl time per state at every viewport;
  screenshots cost 0.24 to 0.74 s per state (2 to 5% of crawl time), checkpoints 0.01 to 0.03 s.
- **`new-tab` edges.** A same-origin link with `target="_blank"` (`/llms.txt` on `/docs` and
  `/developers`) yields a `new-tab` edge with `activated: true` and `risk: 'outbound'` (documented in
  [graph-schema.md](../graph-schema.md)): the pressed control was not risky, and the popup was
  aborted before it loaded. No risky control was pressed in any member.

## Notes on the queued full-mode chunks (2026-11-24 to 2026-12-01)

Four crawl sets, `--mode full --session-limit 1800`, each run by one hand-started worker
(`ariadne queue run --watch`) from one repeating queue job (re-added with `--set` after a failure).
Details, per-chunk timings and the timeline are in [the run doc](2026-11-24-flayr-signed-out-full-chunks.md).
The story's target (5 completed chunks on every member of one set) was reached by the 2026-12-01 set.

- **`flayr-signed-out-set-20261124T035351Z`** (`dpl_BheK...`): stopped by the disk floor at 06:53 UTC
  with `chunk.completed` desktop 2, tablet 2, mobile 1. Other writers took `/pantheon` below
  `queue.minFreeBytes` (10 GiB). Superseded on 2026-11-27, when flayr had been redeployed; kept as a
  record (its desktop also holds 6 states from the newer build).
- **`flayr-signed-out-set-20261127T121201Z`**, with `queue.appVersionChange: refuse`: 1 chunk per
  member, then flayr redeployed (`dpl_7Wkj...` -> `dpl_DQic...`, 13:01 to 13:31 UTC) and the next
  chunk was refused. Desktop and mobile are single-build; tablet's chunk spans the redeploy.
- **t-042:** a `page.goto` timeout back to `/docs/ai-assistants` (after a screenshot timeout on the
  54,566 px `/docs/ai-assistants.md`) failed the job on desktop's first session in both sets;
  re-adding the set continued from the checkpoint.
- **`flayr-signed-out-set-20261201T211509Z`** (`dpl_AVNE...`): desktop 1 chunk, then flayr redeployed
  during tablet's first chunk (21:56 UTC); the page reloaded under the crawler and the job failed
  (`Execution context was destroyed`). Filed as t-056; left as it is.
- **`flayr-signed-out-set-20261201T220412Z`** (`dpl_Eo9r...`, one build on every member,
  `queue.appVersionChange: warn`, no change recorded): **done**, `chunk.completed` 5, 5, 5 after 15
  cycles (22:04 to 06:15 UTC). Cycles 0 to 10 ran on 5b35f00; the worker was stopped by SIGTERM at
  03:45:49 UTC, a minute into mobile's cycle 11 (resumable, not counted), and restarted on 95add09
  (t-056 fix). The job was removed with `queue rm` afterwards, which deleted its per-cycle log, so
  per-chunk timings are reconstructed from state discovery times.
- **R3 checkpoint ratio:** max 0.0128 (0.0004 to 0.0010 outside one high-load chunk) in the 11-24 and
  11-27 sets; 0.0006 to 0.0047 per member in the 12-01 set (per-chunk values lost with the job; the
  worst-case bound on any last chunk is 0.059). No frontier-only checkpoint story.
- robots.txt honoured (200, no opt-out) and no risky control pressed in every chunk.

## Manual schedule (until the 2a queue)

The run queue arrives in 2a. Until then a crawl set runs by hand on dragon, in short resumable
sessions:

- **Session length:** `--session-limit 900` (15 minutes). The limit is per member: when a member
  finishes inside a session, the next member starts in the same invocation with its own 900 s, so
  one invocation can last up to about 30 minutes.
- **One session at a time,** through `scripts/env.sh`, which takes the crawl lock
  (`ARIADNE_LOCK`, else `ARIADNE_HOME/crawl.lock`). With plain `scripts/env.sh` that is
  `/pantheon/shared/ariadne/home/crawl.lock`. `lane-env.sh <lane>` gives each lane its own
  `ARIADNE_HOME`, so a lane's default lock covers only that lane. The 2026-11-22 set ran through
  `lane-env.sh ops` with `ARIADNE_LOCK=/pantheon/shared/ariadne/home/crawl.lock` set, so every session
  held that shared lock: the one a plain `scripts/env.sh` crawl takes. A crawl started from another
  lane with its default lock would not have been excluded.
- **Gap:** at least 10 minutes between the end of one session and the start of the next.
- **Load:** start a session only when the 1-minute load average is below 30. The crawler also
  pauses itself while the load is above `maxLoadAvg` (30); pauses do not count against the budget.
- **Stop rule:** if load pauses push a set past about 6 hours of wall time, stop (it is resumable)
  and resume later with the same command.

```sh
# first session (creates the set and prints its id: flayr-signed-out-set-<stamp>)
scripts/env.sh npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewports desktop,tablet,mobile --session-limit 900
# every later session, until runs/sets/<setId>/set.json says "complete"
scripts/env.sh npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --resume-set flayr-signed-out-set-<stamp> --session-limit 900
# then one summary per member
scripts/env.sh npx tsx src/cli.ts summarize runs/<snapshot-id>/graph.json --out docs/runs/<date>-flayr-signed-out-<viewport>.md
```

The 2026-11-22 set took 7 sessions from 16:52 to 19:34 UTC (2 h 42 min of wall time for 90 minutes
of crawl time): 15, 15, 21, 15, 17 and 15 minutes, and a last one-second session that only closed
the mobile member, which had reached its time limit exactly when its session ended. The crawler paused
twice for load: in session 1 (load 47.6, still 64.7 when the session limit ended the wait) and when
tablet started in session 3 (load 30.0, resumed at 28.6). The third session's start waited 4 minutes
(17:42:54 to 17:46:54 UTC) for the load to drop below 30.

| Session | Start (UTC) | End (UTC) | Load at start | Members run |
|---|---|---|---|---|
| 1 | 16:52:10 | 17:07:14 | 6.3 | desktop |
| 2 | 17:17:52 | 17:32:54 | 17.9 | desktop |
| 3 | 17:46:54 | 18:07:32 | 27.5 | desktop (finished), tablet |
| 4 | 18:17:33 | 18:32:34 | 3.6 | tablet |
| 5 | 18:42:34 | 18:59:34 | 3.0 | tablet (finished), mobile |
| 6 | 19:09:34 | 19:24:35 | 4.0 | mobile |
| 7 | 19:34:35 | 19:34:36 | 10.3 | mobile (closed at its time limit) |

## UI timing notes

| Date | View | Snapshot | Note |
|---|---|---|---|
| 2026-11-23 | App graph (`/graph/<id>`) | flayr signed-out desktop, set `flayr-signed-out-set-20261122T165210Z` | [graph view timing](2026-11-23-flayr-graph-view.md) |
