# Ariadne's own UI, crawled by Ariadne (2026-12-02)

Story `sandbox-self-crawl` (plan `ui-quality-passes`, Step 2). The unchanged crawler was pointed at a look
instance of the UI sandbox and kept one crawl set at desktop, tablet and mobile. The open question was
whether Ariadne can crawl its own UI at all (outline risk 18). **It can:** every member ended
`budget-exhausted` at its 30-state cap, with no failed action, no unreachable state and a screenshot of every state.
The nonce CSP and `frame-ancestors 'none'` did not get in the way of the in-page collector.

## The instance

| Field | Value |
|---|---|
| Started with | `scripts/ui-sandbox.sh start --build 0d0e7061c72caf1dab348318c2baa5aa595c8951 --mode look --port 3390` (through `scripts/env.sh`) |
| Port (fixed, also the config's `startUrl`) | **3390**: `http://127.0.0.1:3390/` |
| `mode` / `stub` / `data` | `look` / `deny-all` / `fixture` |
| Build SHA (the baseline build) | `0d0e7061c72caf1dab348318c2baa5aa595c8951`, the kept build of `sandbox-seed-freeze`; its `src/` and `ui/` trees are identical to the integration branch at `c4e52be` |
| Seed id | `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d`, equal to `git show HEAD:scenarios/ui-quality/seed.id` |
| `content_sha256` | `80e9dd0a4ad1e25aa122315284823e92fcfd9fb8a796095c890b6776efddaa00` (equal to a fresh hash before and after the crawl) |

Before the crawl, the instance was accepted only after the consumer rule: `seed_id` equal to HEAD's
`scenarios/ui-quality/seed.id` (never a root's own `seed.id`), no `TEST-SEED`, `BUILD-OVERRIDE` or `REAL-DATA`
marker, `data: fixture`, `mode: look`, `stub: deny-all`, the config's port, a live pid and a 200 on `/`. The same
check refused six planted copies, one per rule (another seed id, a root `seed.id` naming the planted id, a
`TEST-SEED` marker, a `BUILD-OVERRIDE` marker, `data: local-real`, `mode: act`), and accepted an unplanted copy.

**Restart.** After the crawl the instance was stopped (its process group gone, `state.json` deleted) and
started again with the same command on port 3390. The restarted instance passed the same check, and three
entry URLs taken from the desktop member's `graph.json` answered 200: `/progress`,
`/sets/seedapp-signed-out-set-20261202T093015Z/suggestions` and `/targets/seedapp/priorities`. It was then stopped
and no process of its group remained. A later story that needs the instance again must start it on 3390;
`start --port 3390` fails rather than choosing another port when 3390 is taken.

## The crawl

```sh
ARIADNE_LOCK=<crawl scratch>/crawl.lock ARIADNE_HOME=<crawl scratch>/home ARIADNE_RUNS=<crawl scratch>/runs \
  scripts/env.sh node --import tsx src/cli.ts crawl --config configs/ariadne-ui-sandbox.json --viewports desktop,tablet,mobile
```

The three variables named the crawl's own folder in the plan's scratch, not the instance's folders and not
the real Ariadne home. The crawl's process (one pid for the whole set) held its own `crawl.lock` in every one of 336
samples taken every 5 s while it ran. The machine-wide `crawl.lock` in the shared Ariadne home did not exist
before the crawl, in any of the 337 samples, or after it: it was neither created nor held.

- **Budget** (in the config): `maxStates` 30, `maxDepth` 3, `timeLimitSec` 600, `perRouteCap` 2,
  `maxActionsPerState` 30, `maxSelectOptions` 1, per member. Politeness for a local server: `actionDelayMs`
  250, `settleTimeoutMs` 3000, `navigationTimeoutMs` 30000, `maxLoadAvg` 64 (twice the host's 32 cores; the
  host stayed above the default 30 all afternoon), `loadWaitSec` 30.
- **Safety** (in the config): `blockMutatingRequests` true, `mutatingAllowPatterns` [], `allowedOrigins` [],
  `allowPatterns` [], `blockFormSubmit` true, `respectRobots` true, `excludeRoutes` `^/api/`. Every default
  destructive and action pattern is kept; the config adds the UI's own write verbs to `actionPatterns`
  (buttons only, so same-origin links are still followed): `measure`, `cancel`, `requeue`, `enqueue`, `queue`,
  `accept`, `run again`, `resume`, `retry`, `stop`, `add rule`, `edit weight`, `keep`, `rename`. Without them the
  default patterns would have pressed 17 write buttons per member (Measure set 6, Re-measure set 8, Cancel 2,
  Accept 1); each press would have reached the network block, not the server. (Add to queue is already caught by
  `blockFormSubmit`, and Resume this set is a radio button, not a write.) Two added patterns over-catch: `\bstop\b`
  maps the "Stop after this many chunks" number field and `\bqueue\b` maps one "… · queue" region; both are only
  left unpressed, which is safe.
- **Wall time:** 1690 s, 14:46:13 to 15:14:23 UTC, for 723 s of crawl time (desktop 237 s, tablet 231 s, mobile
  255 s). Load pauses took 960 s: 90 s before the first state, then 270 s more in desktop (360 s in all), 330 s in
  tablet and 270 s in mobile.
- **Load average (1, 5, 15 min):** 83.19, 65.09, 55.93 at the start; 12.35, 43.91, 55.20 at the end. The 1-minute
  figure ranged from 13.3 to 87.9 over the 5-second samples.

## No write reached the instance

1. **The crawl's own record.** No edge with a write verb was pressed in any member: every one of the controls above
   and every form submit is an edge with `activated: false`. Each member's `stats.blockedRequests` is **0**: every
   request other than GET, HEAD or OPTIONS is aborted in the browser and counted there (route layer, the
   browser-wide Fetch session and the guard script, D3), so the count of 0 means the browser sent no such request
   at all. It had none to abort.
2. **The instance's files.** The hashed listing of the instance's `home/` and `runs/` (417 files) was taken before
   and after the crawl. The two listings are byte-identical, and both hash to the `content_sha256` above.
3. **The stub.** The instance's `stub.log` is empty (0 bytes) after the crawl and after the restart: the deny-all
   stub was never invoked. The standalone server's log holds only its start-up lines.

## Per member

| Member | Snapshot | States | Edges | Mapped, never pressed | Requests aborted | Screenshots | Status |
|---|---|---|---|---|---|---|---|
| desktop 1440x900 | `ariadne-ui-local-desktop-20261202T144745Z` | 30 | 332 | 68 (57 action or destructive, 11 form submit) | 0 | 30 of 30 | budget-exhausted (30 states) |
| tablet 768x1024 | `ariadne-ui-local-tablet-20261202T145612Z` | 30 | 332 | 68 (57, 11) | 0 | 30 of 30 | budget-exhausted (30 states) |
| mobile 390x844 | `ariadne-ui-local-mobile-20261202T150533Z` | 30 | 332 | 68 (57, 11) | 0 | 30 of 30 | budget-exhausted (30 states) |

All three members found the same 30 states in the same order. The UI keeps the same controls at every width, so
the breadth-first frontier is the same at each width. Of the 68 mapped edges per member, 36 are the scrollable
"Members of crawl set …" regions of the home page: 35 caught by the `create` action pattern ("created …") and 1 by
`queue`. Those patterns are over-cautious here: the regions write nothing.

**For the contrast stage (`a11y-contrast-stage-report`):** `ariadne contrast` writes `<runDir>/contrast.json` by
default and takes the lock from `ARIADNE_LOCK`, else `ARIADNE_HOME/crawl.lock` (the machine-wide one under plain
`scripts/env.sh`). Pass `--out` to a scratch path and set `ARIADNE_LOCK` under scratch, so the kept set in
/pantheon/shared stays unchanged and the shared lock is never taken. The build 0d0e7061 is kept reachable by the
ref `refs/keep/uq-sandbox-build-0d0e706`.

## Route views reached

The 15 `kind: route` entries of `scenarios/ui-quality/views/` were matched against every state's URL path (a
`{param}` is one path segment). **8 of 15** were reached by at least one state of the desktop member. Tablet and
mobile reached the same 8:

- reached: `home`, `set`, `features`, `flows-table`, `suggestions`, `progress`, `job`, `priorities`;
- not reached: `states-table`, `state-detail`, `app-overview`, `app-graph`, `flow-detail`, `viewport-compare`,
  `not-found`.

These seven were not refused. The 30-state cap was spent at depth 1 on the seed's 15 crawl-set pages and their
priorities pages (the home page links every set), so the snapshot pages and flow details at depth 2 and 3
were never reached. A larger `maxStates`, or a priority rule for `/snapshots/`, would reach them. That would be a
config change for a later story; the crawler needs none. `not-found` is reached only by an unknown URL, and the crawler follows only links it finds on pages.

29 of the 30 states per member carry an `entryUrl`, all on `http://127.0.0.1:3390/`; none is on another
origin. The 30th (`324a40c5a8b32147`, a second state of `/targets/seedapp/priorities` reached by an in-page action) has
none: it is reachable by replay only, which the contrast stage skips as it revisits by entry URL.

## The kept set

Set `ariadne-ui-local-set-20261202T144615Z`, status `complete`, configHash
`8ad75e0ecb9053907b0b2e6c157b6dc58d18fc12a893a68cae77f1b6eab3088b`. The set folder and the three member folders
(graph.json, graph.sqlite, checkpoint, features, suggestions, robots and screens; 14 MB) are kept, laid out as a
runs root, in `/pantheon/shared/ariadne/ui-quality/self-crawl/` beside the seed archive. `SHA256SUMS` there gives
each `graph.json`'s SHA-256, and `sha256sum -c SHA256SUMS` passes:

| Member graph.json | SHA-256 |
|---|---|
| desktop | `eef69b2bbb8dd8f4c0244cabb27fb9d55dd884ab6bfe49ea35245cd49720e8cf` |
| tablet | `c55410e46b7ae80d5195fee758a6effcec02ae455030df7c315d88cd856772f0` |
| mobile | `1a2716c80f72cb9f78e22e4878ff96ec1e7fc615847921e31e12a8cb796fdac1` |

`set.json` is kept as the crawler wrote it, so its member `runDir` values name the crawl's original scratch
folders. Point `ARIADNE_RUNS` at the kept folder's `runs/`, and readers find each member by its snapshot id.
Neither graphs nor screenshots are committed.

## Notes

- **App version** is `unknown`: the crawler found no app version marker on the UI's pages.
- **Robots:** `robots.txt` answered 404 (`allow-all`; `disallowedHits` 0), so every route is allowed; `respectRobots` stays true.
- **Typing:** none (`typing` is empty). Nothing was typed into the priorities or enqueue forms.
- The config carries a `contrast` block (light and dark by `colorScheme`, `maxStates` 90) for
  `a11y-contrast-stage-report`. The contrast stage itself was not run here.

The summaries `ariadne summarize` wrote for each member follow.

## ariadne-ui / local / desktop (1440x900)

- Snapshot: `ariadne-ui-local-desktop-20261202T144745Z`
- Start URL: http://127.0.0.1:3390/
- App version: unknown
- Started: 2026-12-02T14:47:45.248Z; finished: 2026-12-02T14:56:12.170Z; elapsed 237s
- Status: **budget-exhausted** (caps hit: 56 new states skipped, 14 actions capped)
- Budget: maxStates=30, maxDepth=3, timeLimitSec=600, perRouteCap=2, maxActionsPerState=30, maxSelectOptions=1, replayChainLimit=10, hardMaxStates=5000

| Metric | Count |
|---|---|
| States (screens + modals/menus/tabs) | 30 |
| States fully explored | 30 |
| Distinct routes | 29 |
| States with an open dialog | 0 |
| Max discovery depth (min hops found) | 2 |
| Controls recorded (all states) | 456 |
| Edges | 332 |
| Edges performed | 86 |
| Edges inferred from a known link target | 178 |
| Edges mapped but never pressed (risky) | 68 |
|   of which destructive | 57 |
|   of which form-submit | 11 |
| Edges not followed (budget) | 56 |
| Actions performed | 100 |
| Actions failed | 0 |
| Replays | 2 |
| Unreachable states | 0 |
| Near-duplicate merges | 0 |
| Requests blocked (analytics, mutations) | 0 |

### Top 20 heaviest screens by control count

| # | Route | Title / dialog | Controls | Visible | Folded | Hidden | Risky | Discovery depth (min hops found) | State |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `/` | Crawl sets · Ariadne | 69 | 17 | 52 | 0 | 21 | 0 | `4b81544e68fb8658` |
| 2 | `/sets/seedapp-signed-out-set-20261202T093015Z/flows` | Flows · Ariadne | 35 | 17 | 0 | 18 | 2 | 2 | `3c94c93b04b5f96d` |
| 3 | `/sets/seedapp-signed-out-set-20261202T093015Z/suggestions` | Suggestions · Ariadne | 21 | 21 | 0 | 0 | 3 | 2 | `3236750afb0cea4e` |
| 4 | `/progress` | Crawl progress · Ariadne | 17 | 14 | 3 | 0 | 5 | 1 | `cc113980666d958b` |
| 5 | `/sets/seedapp-signed-out-set-20261202T093015Z/features` | Features · Ariadne | 16 | 16 | 0 | 0 | 0 | 2 | `b67afed6373d16e3` |
| 6 | `/sets/worstcase-queue-set-20261201T000000Z` | Crawl set · Ariadne | 14 | 14 | 0 | 0 | 2 | 1 | `b1c89ddd64e8a71d` |
| 7 | `/sets/featview-signed-out-set-20261123T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `7e54957fca866b50` |
| 8 | `/sets/fixture-signed-out-set-20261202T092618Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `00b5c46c20c69c8d` |
| 9 | `/sets/fixture-signed-out-set-20261202T092913Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `722bc9258fcfc5d9` |
| 10 | `/sets/fl6-signed-out-set-20261123T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `946e2ef128a4b47d` |
| 11 | `/sets/seedapp-signed-out-set-20261202T093015Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `b49486bc97009eab` |
| 12 | `/sets/sugempty-signed-out-set-20261124T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `356d2019ec24d417` |
| 13 | `/sets/sugview-signed-out-set-20261124T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `8563b4152ddf75ea` |
| 14 | `/sets/worstcase-damaged-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `df2bbeb15c1a940a` |
| 15 | `/sets/worstcase-empty-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `e6dc8d6e4380ec6c` |
| 16 | `/sets/worstcase-mixed-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `72d98c8456f6b90c` |
| 17 | `/sets/worstcase-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `49abcd48884157fc` |
| 18 | `/sets/worstcase-stale-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `140482c75e175215` |
| 19 | `/sets/worstcase-unmeasured-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `64322cf8db0e07a2` |
| 20 | `/targets/worstcase/priorities` | Priorities · Ariadne | 12 | 12 | 0 | 0 | 1 | 1 | `9e9b80634d20e786` |

## ariadne-ui / local / tablet (768x1024)

- Snapshot: `ariadne-ui-local-tablet-20261202T145612Z`
- Start URL: http://127.0.0.1:3390/
- App version: unknown
- Started: 2026-12-02T14:56:12.389Z; finished: 2026-12-02T15:05:33.415Z; elapsed 231s
- Status: **budget-exhausted** (caps hit: 56 new states skipped, 14 actions capped)
- Budget: maxStates=30, maxDepth=3, timeLimitSec=600, perRouteCap=2, maxActionsPerState=30, maxSelectOptions=1, replayChainLimit=10, hardMaxStates=5000

| Metric | Count |
|---|---|
| States (screens + modals/menus/tabs) | 30 |
| States fully explored | 30 |
| Distinct routes | 29 |
| States with an open dialog | 0 |
| Max discovery depth (min hops found) | 2 |
| Controls recorded (all states) | 456 |
| Edges | 332 |
| Edges performed | 86 |
| Edges inferred from a known link target | 178 |
| Edges mapped but never pressed (risky) | 68 |
|   of which destructive | 57 |
|   of which form-submit | 11 |
| Edges not followed (budget) | 56 |
| Actions performed | 100 |
| Actions failed | 0 |
| Replays | 2 |
| Unreachable states | 0 |
| Near-duplicate merges | 0 |
| Requests blocked (analytics, mutations) | 0 |

### Top 20 heaviest screens by control count

| # | Route | Title / dialog | Controls | Visible | Folded | Hidden | Risky | Discovery depth (min hops found) | State |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `/` | Crawl sets · Ariadne | 69 | 14 | 55 | 0 | 21 | 0 | `4b81544e68fb8658` |
| 2 | `/sets/seedapp-signed-out-set-20261202T093015Z/flows` | Flows · Ariadne | 35 | 17 | 0 | 18 | 2 | 2 | `3c94c93b04b5f96d` |
| 3 | `/sets/seedapp-signed-out-set-20261202T093015Z/suggestions` | Suggestions · Ariadne | 21 | 21 | 0 | 0 | 3 | 2 | `3236750afb0cea4e` |
| 4 | `/progress` | Crawl progress · Ariadne | 17 | 12 | 5 | 0 | 5 | 1 | `cc113980666d958b` |
| 5 | `/sets/seedapp-signed-out-set-20261202T093015Z/features` | Features · Ariadne | 16 | 16 | 0 | 0 | 0 | 2 | `b67afed6373d16e3` |
| 6 | `/sets/worstcase-queue-set-20261201T000000Z` | Crawl set · Ariadne | 14 | 14 | 0 | 0 | 2 | 1 | `b1c89ddd64e8a71d` |
| 7 | `/sets/featview-signed-out-set-20261123T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `7e54957fca866b50` |
| 8 | `/sets/fixture-signed-out-set-20261202T092618Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `00b5c46c20c69c8d` |
| 9 | `/sets/fixture-signed-out-set-20261202T092913Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `722bc9258fcfc5d9` |
| 10 | `/sets/fl6-signed-out-set-20261123T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `946e2ef128a4b47d` |
| 11 | `/sets/seedapp-signed-out-set-20261202T093015Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `b49486bc97009eab` |
| 12 | `/sets/sugempty-signed-out-set-20261124T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `356d2019ec24d417` |
| 13 | `/sets/sugview-signed-out-set-20261124T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `8563b4152ddf75ea` |
| 14 | `/sets/worstcase-damaged-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `df2bbeb15c1a940a` |
| 15 | `/sets/worstcase-empty-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `e6dc8d6e4380ec6c` |
| 16 | `/sets/worstcase-mixed-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `72d98c8456f6b90c` |
| 17 | `/sets/worstcase-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `49abcd48884157fc` |
| 18 | `/sets/worstcase-stale-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `140482c75e175215` |
| 19 | `/sets/worstcase-unmeasured-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `64322cf8db0e07a2` |
| 20 | `/targets/worstcase/priorities` | Priorities · Ariadne | 12 | 12 | 0 | 0 | 1 | 1 | `9e9b80634d20e786` |

## ariadne-ui / local / mobile (390x844)

- Snapshot: `ariadne-ui-local-mobile-20261202T150533Z`
- Start URL: http://127.0.0.1:3390/
- App version: unknown
- Started: 2026-12-02T15:05:33.726Z; finished: 2026-12-02T15:14:18.733Z; elapsed 255s
- Status: **budget-exhausted** (caps hit: 56 new states skipped, 14 actions capped)
- Budget: maxStates=30, maxDepth=3, timeLimitSec=600, perRouteCap=2, maxActionsPerState=30, maxSelectOptions=1, replayChainLimit=10, hardMaxStates=5000

| Metric | Count |
|---|---|
| States (screens + modals/menus/tabs) | 30 |
| States fully explored | 30 |
| Distinct routes | 29 |
| States with an open dialog | 0 |
| Max discovery depth (min hops found) | 2 |
| Controls recorded (all states) | 456 |
| Edges | 332 |
| Edges performed | 86 |
| Edges inferred from a known link target | 178 |
| Edges mapped but never pressed (risky) | 68 |
|   of which destructive | 57 |
|   of which form-submit | 11 |
| Edges not followed (budget) | 56 |
| Actions performed | 100 |
| Actions failed | 0 |
| Replays | 2 |
| Unreachable states | 0 |
| Near-duplicate merges | 0 |
| Requests blocked (analytics, mutations) | 0 |

### Top 20 heaviest screens by control count

| # | Route | Title / dialog | Controls | Visible | Folded | Hidden | Risky | Discovery depth (min hops found) | State |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `/` | Crawl sets · Ariadne | 69 | 14 | 55 | 0 | 21 | 0 | `4b81544e68fb8658` |
| 2 | `/sets/seedapp-signed-out-set-20261202T093015Z/flows` | Flows · Ariadne | 35 | 17 | 0 | 18 | 2 | 2 | `3c94c93b04b5f96d` |
| 3 | `/sets/seedapp-signed-out-set-20261202T093015Z/suggestions` | Suggestions · Ariadne | 21 | 13 | 8 | 0 | 3 | 2 | `3236750afb0cea4e` |
| 4 | `/progress` | Crawl progress · Ariadne | 17 | 9 | 8 | 0 | 5 | 1 | `cc113980666d958b` |
| 5 | `/sets/seedapp-signed-out-set-20261202T093015Z/features` | Features · Ariadne | 16 | 16 | 0 | 0 | 0 | 2 | `b67afed6373d16e3` |
| 6 | `/sets/worstcase-queue-set-20261201T000000Z` | Crawl set · Ariadne | 14 | 14 | 0 | 0 | 2 | 1 | `b1c89ddd64e8a71d` |
| 7 | `/sets/featview-signed-out-set-20261123T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `7e54957fca866b50` |
| 8 | `/sets/fixture-signed-out-set-20261202T092618Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `00b5c46c20c69c8d` |
| 9 | `/sets/fixture-signed-out-set-20261202T092913Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `722bc9258fcfc5d9` |
| 10 | `/sets/fl6-signed-out-set-20261123T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `946e2ef128a4b47d` |
| 11 | `/sets/seedapp-signed-out-set-20261202T093015Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `b49486bc97009eab` |
| 12 | `/sets/sugempty-signed-out-set-20261124T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `356d2019ec24d417` |
| 13 | `/sets/sugview-signed-out-set-20261124T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `8563b4152ddf75ea` |
| 14 | `/sets/worstcase-damaged-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `df2bbeb15c1a940a` |
| 15 | `/sets/worstcase-empty-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `e6dc8d6e4380ec6c` |
| 16 | `/sets/worstcase-mixed-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `72d98c8456f6b90c` |
| 17 | `/sets/worstcase-signed-out-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `49abcd48884157fc` |
| 18 | `/sets/worstcase-stale-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `140482c75e175215` |
| 19 | `/sets/worstcase-unmeasured-set-20261201T000000Z` | Crawl set · Ariadne | 13 | 13 | 0 | 0 | 2 | 1 | `64322cf8db0e07a2` |
| 20 | `/targets/worstcase/priorities` | Priorities · Ariadne | 12 | 7 | 5 | 0 | 1 | 1 | `9e9b80634d20e786` |

