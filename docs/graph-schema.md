# Graph schema (schemaVersion 2)

One crawl run is one **snapshot**: a single target, role and viewport, at one app version and
time. A run writes these files to `runs/<snapshot-id>/`:

| File | What it is |
|---|---|
| `graph.json` | The canonical snapshot (shape below). Pretty-printed (2 spaces) while that fits V8's string limit, else compact JSON; see [Size limit](#size-limit). |
| `graph.sqlite` | The same data as SQLite, for queries. |
| `checkpoint.json` | `CheckpointV2` (`checkpointVersion` 2): everything needed to `--resume`, the frontier included. `graph` is a v2 graph. See [Checkpoint v2](#checkpoint-v2-checkpointjson-c8). |
| `screens/<stateId>.webp` or `.png` | One full-page screenshot per state (Screenshot, below). The directory is 0700 and each image 0600. It is absent when `screenshots.enabled` is false or no capture succeeded. |

Derived files sit beside them; see [Sibling artifacts](#sibling-artifacts).

The snapshot id is `<target>-<role>-<viewport>-<UTC yyyymmddThhmmssZ>`, e.g.
`flayr-signed-out-desktop-20261117T004608Z`. Types live in `src/model.ts`; keep that file,
`SQL_SCHEMA` in `src/store.ts` and this document in sync. Readers reject every other version:
`readGraphJson` throws on a `schemaVersion` that is not 2.

**Version 2 is one bump.** It carries every field that the crawler, the measures and the audits
need. A field that nothing collects yet is present and `null` until the story that fills it, named
in the "Filled by" columns below. Later stories fill fields. They never add, rename or retype one,
and there is no version 3 planned: a missing field is a founder decision, not a quiet bump.
`null` always means "not collected", never "collected and empty".

**One addition since: two optional State fields.** `wordCount` and `sectionCount` came with the
merge of main (PANT-1388, D13). They are optional, not nullable: the crawler writes both on every
new state, a snapshot taken before the merge has neither key, and every reader must accept their
absence. No existing field was renamed or retyped, so the version is still 2. The owner is asked to
confirm this in the merge PR.

**A second one: `State.screenshotNote`** (dead-page triage, 2026-12-03). Optional, not nullable, and
absent on most states: it says why a state's image is missing or covers less than the page (below).
It is in `graph.json` and `checkpoint.json` only, not in `graph.sqlite`. Every reader must accept its
absence. The version is still 2.

## JSON

```jsonc
{
  "snapshot": {
    "id": "flayr-signed-out-desktop-20261117T004608Z",
    "schemaVersion": 2,
    "target": "flayr",
    "startUrl": "https://flayr.social/",
    "appVersion": "vercel:dpl_99yM7Wv796UTnSXoMqimhbS9CGE4", // null if not detectable
    "role": "signed-out",
    "viewport": { "name": "desktop", "width": 1440, "height": 900, "class": "desktop" },
    "crawlSet": "flayr-signed-out-set-20261117T004608Z",   // the crawl set this snapshot belongs to
    "mode": "bounded",              // bounded | full | flows
    "theme": "default",
    "configHash": "9f2c…",          // 64 hex chars: sha256 of the canonical crawl config
    "measureConfigHash": null,
    "exemplar": null,               // "good" | null
    "robots": null,                 // RobotsMeta
    "startedAt": "2026-11-17T00:46:08.000Z",
    "finishedAt": "…",              // null while running
    "status": "complete",           // running | complete | budget-exhausted | interrupted
    "stopReason": null,             // e.g. "time limit 1800s", "caps hit: 12 new states skipped, 40 actions capped", "session limit 500s (resume to continue)"
                                    // full mode also: "chunk states 100 (resume to continue)", "total states 5000", "total time 36000s", "hard state ceiling"
                                    // every mode, budget-exhausted: "size-ceiling: checkpoint.json reached 80% of the string limit (536870888 characters or UTF-8 bytes) at 4210 states" (Size limit)
                                    // flows mode, with status complete: "every declared flow reached; 12 states left unexplored"
                                    //   (the walkthroughs are done; the app is not fully mapped)
                                    // status interrupted: "page timeouts: 5 in a row, the last a navigation timeout at <url> (resume to continue)" (t-042),
                                    //   "app version changed during the session (<from> -> <to>, ...); queue.appVersionChange is \"refuse\"" (t-044)
    "ariadneVersion": "0.1.0",
    "budget": { "maxStates": 150, "maxDepth": 5, "timeLimitSec": 1800, "perRouteCap": 6, "maxActionsPerState": 60, "maxSelectOptions": 2, "replayChainLimit": 10, "hardMaxStates": 5000 },
    "stats": {
      "actionsPerformed": 0, "actionsFailed": 0, "replays": 0, "unreachableStates": 0,
      "blockedRequests": 0, "nearDuplicateMerges": 0, "budgetSkips": 0,
      "elapsedSec": 0,              // crawl time, summed across resumes, excluding host-load pauses
      "screenshotSec": 0, "auditSec": null, "styleSec": null, "checkpointSec": 0
      // "pageTimeouts": 2, "pageTimeoutLog": [PageTimeout]   only after a page timeout (t-042)
      // "givenUpStates": [GivenUpState]                     only after a state was given up (t-042)
      // "pageReloads": 1, "pageReloadLog": [PageReload]     only after a page reloaded under the crawler (t-056)
    }
    // "appVersionChanges": [AppVersionChange]              only after an app version change (t-044)
  },
  "states": [ /* State */ ],
  "edges":  [ /* Edge */ ]
}
```

**Status values:**

- `complete`: the queue emptied and no cap cut anything.
- `budget-exhausted`: a budget stopped the crawl (time or states), or caps skipped some states or
  actions.
- `interrupted`: stopped by `--session-limit`, SIGINT/SIGTERM or an error. It can be resumed.

### Snapshot

The version 1 fields (`id`, `schemaVersion`, `target`, `startUrl`, `appVersion`, `role`,
`startedAt`, `finishedAt`, `status`, `stopReason`, `ariadneVersion`, `budget`, `stats`) are
unchanged and shown in the example above. Version 2 adds:

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `viewport` | `Viewport & { class }` | `{ name, width, height, isMobile?, hasTouch?, class }`. `class` is `desktop`, `tablet`, `mobile` or `custom`: the kind of device, so that measures compare like with like. | `viewport-presets-crawl-sets` (1c): the resolved viewport (`resolveViewport` in `src/config.ts`, D9) without its `source`. A preset name, or a config entry under a preset name, keeps its class (`phone` → `mobile`); a config-only name and any `WxH[,touch]` are `custom`. Snapshots from before 1c carry the interim rule by name (`desktop`, `tablet`, `phone`/`mobile`, else `custom`). |
| `crawlSet` | `string \| null` | Id of the crawl set (one target and role across several viewports, [below](#crawl-sets-runssetssetidsetjson-c10)) this snapshot is a member of. Every crawl since 1c is a crawl set (a single `--viewport` is a set of one), so `null` only on older snapshots and on crawls run through the library outside a set. A checkpoint with `crawlSet` null resumed with `--resume` joins the new set that resumes it. Every pre-1c checkpoint was written before checkpoint v2, so it is v1 and is refused on resume (`checkpoint v1 is not resumable; re-crawl`). Its `graph.json`, if any, still reads. | `viewport-presets-crawl-sets` (1c) |
| `mode` | `'bounded' \| 'full' \| 'flows'` | How the crawl was budgeted (D10 part 3): `bounded` (default) is the capped crawl, `full` the chunked crawl that ignores `maxStates` / `maxDepth` / `timeLimitSec` and runs until its frontier is empty or an overall cap is reached, `flows` the goal-directed crawl towards the declared flows (bounded's caps, soft `maxDepth`; D10 part 4). A `--flows-first` crawl is `full` (its phases are in the checkpoint). Set by `--mode` when the snapshot starts; a resume in the other mode is refused. In `graph.sqlite` it is `snapshots.mode`. | `schema-v2-contract` (1a) writes `bounded`. `crawl-mode-full` (2a) fills `full`; `crawl-mode-flows` (2c) adds `flows`. No field change. |
| `theme` | `string` | Colour theme the crawl ran in. Only `default` for now. | `schema-v2-contract` (1a) |
| `configHash` | `string` | sha256 (64 hex chars) of the canonical resolved crawl config, minus `outDir` and `role.storageState`. Canonical means JSON with object keys sorted at every level and arrays kept in order (`canonicalJson()` and `configHash()` in `src/config.ts`). The measure config (`CrawlConfig.measureConfig`) counts by content, never by path; a `null` one is left out, so a config without one keeps the hash it had before measure configs existed. The frontier weights (`frontier`) and priority rules (`priorityRules`: the priorities file's rules, then `--priority` flags) count by content the same way. Empty rules and default weights are left out, so a default config keeps its pre-frontier hash, and changing a priority rule changes the hash. Filled on every snapshot (first-run value; see below). Two snapshots with the same hash were crawled with the same rules. | `schema-v2-contract` (1a) |
| `measureConfigHash` | `string \| null` | sha256 (64 hex chars) of the target's measure config (`hashMeasureConfig()` in `src/measure/config.ts`: `canonicalJson()` of its six C4 fields, the same value `measureConfigHash()` in `src/measure/scores.ts` gives for it), or `null` when the crawl had none. Its flows' `to` matchers are the goals the crawler checks each new state against ([docs/flows.md](flows.md)). On `--resume` it keeps its first-run value, like `configHash`. A measure config that changed since the checkpoint is logged as a warning once, in the first session under it, because `CheckpointV2.measureConfigHash` records the measure config of the session that wrote it (it changes `configHash` too, so the crawl-set runner warns as well). | `statematcher-flow-config` (2a) fills it whenever a measure config is present; no field change. `crawl-mode-flows` (2c) uses the same flows to steer a `flows`-mode crawl. |
| `exemplar` | `'good' \| null` | Set by the exemplar batch on a snapshot of a site chosen as a good example. | Epic 2 (6a, exemplar batch) |
| `robots` | `RobotsMeta \| null` | What the crawler learned from the start origin's robots.txt, or the reasoned opt-out (D11). Every crawl since `robots-txt-respect` fills it; `null` only in snapshots written before it. | `robots-txt-respect` (1b) |
| `usedStorageState` | `boolean`, optional | Whether any chunk of the crawl loaded a configured browser storage state (`role.storageState`); the role's name does not say so. The crawler writes it on every new snapshot; it becomes `true` once a browser context has been created with a storage state, and stays so across resumes. A session that never launches a browser (a resume stopped at a cap) leaves it as it was. Absent in older snapshots, which therefore cannot prove a signed-out crawl: the signed-out eligibility class of the tiler requires `false`. | `triage-and-judge` |
| `appVersionChanges` | `AppVersionChange[]`, optional | App version changes seen during a session, in order ([below](#app-version-during-a-session-t-044)). The key is absent when no change was seen, so older graphs and graphs without a change are unchanged. In `graph.sqlite` it is `snapshots.app_version_changes_json` (NULL when absent). | triage t-044 |
| `pin` | `PinCitation`, optional | The pinned deployment the snapshot crawled (D17, [pinned-crawls.md](pinned-crawls.md)): `{ name, url, source: 'record' \| 'env', repo, pr, branch, commit, deploymentId, recordedAt }` (the last six `null` when the URL came from `ARIADNE_PIN_URL` and no record holds it). Absent on unpinned crawls. | D17 |
| `signIn` | `{ email?, mode?, userId?, storageStateAt }`, optional | The signed-in role's test address and the time its storageState was written (refreshed on resume). With `role.signIn.mode: "ticket"` (the production test account, docs/auth.md): `mode: "ticket"` and the Clerk `userId` instead of `email`. Never the session itself. Absent for roles without `role.signIn`. | D16 |
| `clerk` | `{ frontendApi, keyUrl }`, optional | The Clerk development instance whose dev-browser handshake was allowed (`safety.clerkDevHandshake`), or, with `role.signIn.mode: "ticket"`, the production instance of the signed-in crawl: the Frontend API host and the page its key was read from. | D16 |
| `orgGuard` | `{ expectOrgId?, forbiddenOrgIds, seen, checks, noClerk?, unverified?, statesChecked?, statesUnchecked?, states?, user?, afterCapture?, afterCaptureNoPage? }`, optional | The live Clerk guard: organizations seen (in order, `null` = none) and pages checked (`checks`, this snapshot). `noClerk`: pages on `role.signIn.noClerkPaths` recorded without Clerk; `unverified`: pages the guard could not check (each stopped the session). At the end of the session, `statesChecked` / `statesUnchecked` / `states` count the graph's states by `authCheck.checked` (states of a snapshot from before the guard count unchecked). `user`: the signed-in user the snapshot is crawled as (the first the guard saw; another stops the session). `afterCapture`: states whose Clerk state was read again after their capture (it must agree with the check, docs/auth.md). `afterCaptureNoPage`: states recorded on their check before the capture alone, because the capture left no image and its page was replaced by a blank fresh one (a page timeout) or reloaded under the capture (crawl follow-ups, review B-3). The optional fields are absent in older snapshots. Present once a signed-in or org-guarded crawl checked a page. | D16 |
| `webSockets` | `{ closed, relayed, framesSent, framesDropped }`, optional | Page sockets closed or relayed and client frames sent on (including actions `safety.webSocketAllowActions` let through) or dropped under `safety.webSocketBlock` rules. Present only when a config has a rule. | D16 |

The five D16/D17 keys are in `graph.json` and `checkpoint.json` only, not in `graph.sqlite`: they
describe how a session ran, not the graph, and an absent key leaves older graphs unchanged.

On `--resume`, `budget` is refreshed from the current config. In full mode only `perRouteCap`, `maxActionsPerState`, `maxSelectOptions`, `replayChainLimit` and `hardMaxStates` apply; `maxStates`, `maxDepth` and `timeLimitSec` are recorded but ignored (D10 part 3). `hardMaxStates` (default 5000, a positive integer up to 5000 that cannot be switched off; see [Size limit](#size-limit)) is the per-member state ceiling of full mode, and of flows mode as `min(maxStates, hardMaxStates)` (SEC MOD-7). `configHash` on the snapshot keeps its first-run value (as `measureConfigHash` does). `CheckpointV2.configHash` holds the hash of the session that wrote the checkpoint, and a resume whose config differs from it logs `warning: config changed since checkpoint (configHash <old> -> <new>)`. That happens once per change, and the crawl continues (D10).

**RobotsMeta**

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `fetched` | `boolean` | robots.txt of the start origin was requested (or reused from `<runDir>/robots.json` on resume). `false` only with the opt-out. | `robots-txt-respect` (1b) |
| `status` | `number \| null` | HTTP status of the last response (after at most 5 redirects). `null`: no response (network error, the 10 s timeout, a refused redirect) or the opt-out. 2xx: the file's rules; 4xx other than 429: everything allowed; 429, 5xx or no response: everything disallowed (fail closed). | `robots-txt-respect` (1b) |
| `optOut` | `boolean` | Our own reasoned opt-out: the config set `safety.respectRobots: false`, so robots.txt was not fetched at all. | `robots-txt-respect` (1b) |
| `optOutReason` | `string \| null` | `safety.robotsOptOutReason` when `optOut`, else `null`. | `robots-txt-respect` (1b) |
| `crawlDelaySec` | `number \| null` | `Crawl-delay` of the group that applies to the crawler, if it sets one. It only ever raises `politeness.actionDelayMs`; above 60 s the crawl stops (`robots: Crawl-delay <N>s exceeds cap 60s`). | `robots-txt-respect` (1b) |
| `disallowedHits` | `number` | The one counter of robots aborts: navigation requests the interceptor aborted because robots.txt disallows them. Links skipped and soft navigations discarded are visible as `robots` edges, not here, and robots aborts are not in `stats.blockedRequests`. | `robots-txt-respect` (1b) |

The robots.txt decision per allowed origin (start origin and `safety.allowedOrigins`) is cached in
`<runDir>/robots.json` (0600): `{ "<origin>": { status, rules, crawlDelaySec, reason, fetchedAt } }`,
where `rules` is the selected group's `{ allow, pattern }[]`, `"allow-all"` or `"disallow-all"`, and
`fetchedAt` is milliseconds since the epoch. A resume reuses 2xx and 4xx (not 429) entries younger
than 24 hours and fetches the others again. A resume of a snapshot with states whose refetch fails for
now (a network error, a timeout, a 429 or a 5xx), for the start origin or for an origin whose answer it
could read before, loads no page and ends `interrupted` with `stopReason`
`robots unavailable: <origin>: <reason> (resume to continue)`: nothing is judged by the fail-closed
policy, the frontier is kept, and the older readable entry stays in the cache. A start URL robots.txt
disallows gives a snapshot with zero states, `status: 'interrupted'` and `stopReason`
`robots: start URL disallowed (<reason>)`; a resume checks again inside the same snapshot id.

**CrawlStats** (`stats`). The version 1 counters are unchanged. Version 2 adds four timers, in
seconds, summed across resumes:

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `screenshotSec` | `number` | Time spent capturing screenshots, failed attempts included. `0` when screenshots are off. | `screenshot-capture` (1a) |
| `auditSec` | `number \| null` | Time spent on in-page axe accessibility audits, failed and timed-out runs included (`null` when `quality.axe` is false or no state was audited). | `quality-facts-collector` |
| `styleSec` | `number \| null` | Time spent in the in-page quality pass (computed-style sampling and quality facts), failed attempts included. The pass runs inside every collect that can become a new state (the start page and each collect after an action, in `settle`), not only for states that are recorded, so this is the pass's whole crawl cost. `null` when both `quality.facts` and `quality.axe` are false or no pass ran. | `quality-facts-collector` |
| `checkpointSec` | `number` | Time spent serialising and writing `checkpoint.json`. | `screenshot-capture` (1a) |

All filled timers (`screenshotSec`, `checkpointSec`, `styleSec`, `auditSec`) are kept to the microsecond and are crawl time: they are part of `elapsedSec`
and count against `budget.timeLimitSec`, unlike a host-load pause. `checkpoint.json` cannot hold the
time of its own write, so its `checkpointSec` is one write behind the value in `graph.json`.

Triage t-042 adds three optional fields, each absent until it has something to hold (so `stats_json`
of every other graph is unchanged):

| Field | Type | Meaning |
|---|---|---|
| `pageTimeouts` | `number`, optional | Page timeouts the crawler recorded and recovered from, summed across sessions. A page timeout recorded against a state that a stop then drops while it is being added (found again next session) is taken back, from the count and the log (crawl follow-ups, review F9). |
| `pageTimeoutLog` | `PageTimeout[]`, optional | The first 200 (`PAGE_TIMEOUT_LOG_MAX`) of them, in order. |
| `givenUpStates` | `GivenUpState[]`, optional | States given up after 3 (`MAX_STATE_TIMEOUT_ATTEMPTS`) attempts ended in page timeouts, in order: `{ stateId, url, attempts, at }`, `url` being its entry URL (else its URL). Each is also counted in `unreachableStates` and marked explored. |

Triage t-056 adds two more, absent until a page reloaded under the crawler
([Page reloads under the crawler](#page-reloads-under-the-crawler-t-056)):

| Field | Type | Meaning |
|---|---|---|
| `pageReloads` | `number`, optional | Times the page reloaded or navigated by itself under a page call of the crawler and the crawl went on, summed across sessions. Never counted in `pageTimeouts`. |
| `pageReloadLog` | `PageReload[]`, optional | The first 200 (`PAGE_RELOAD_LOG_MAX`) of them, in order. |

A state given up because the page kept reloading is in `givenUpStates` like one given up after page
timeouts; its `attempts` count both.

Crawl follow-ups (review A-1) add one more, absent until the process itself was paused:

| Field | Type | Meaning |
|---|---|---|
| `hostPausedSec` | `number`, optional | Seconds the crawling process did not run at all, summed across sessions: the host's pause tool froze its cgroup, or a SIGSTOP stopped it. Seen as a timer that fires at least 30 s (`HOST_PAUSE_MIN_MS`) later than due, with the wall clock and the monotonic clock in step and almost no CPU used over the gap (`src/crawl/host-pause.ts`). Counted as paused time, like a wait for the host load: it is not crawl time (`elapsedSec`, the time budget, `chunk.usage.timeSec`), and a page step whose own timer ran out across it is not a page timeout: the step is tried again in a fresh page (`~ host paused: the <step> ran out of time after the process was paused for N s during it: not a page timeout; ...`). The session limit (`--session-limit`) stays wall time, as with a load wait. Logged as `~ the process was paused for N s (no timer ran from <time> to <time>): counted as paused time, not crawl time`. |

Dead-click counting (2026-12-22) adds three more, absent until there is something to list:

| Field | Type | Meaning |
|---|---|---|
| `actionsCovered` | `number`, optional | Clicks not pressed because another element was on top of the control at the centre of its visible box (an open panel, a sheet's backdrop, a menu), summed across sessions. Checked just before the click (`src/crawl/cover.ts`); the control itself, an element inside it, its label and an ancestor it lets clicks through to do not count as covering. Never counted in `actionsFailed`: a person closes the panel first. Logged as `~ <action>: covered by <element> (not pressed, not a dead click)`. |
| `coveredActionLog` | `ActionMiss[]`, optional | The first 200 (`ACTION_LOG_MAX`) of them, in order: `stateId`, `route`, `action`, `message`, `coveredBy`, `at`. |
| `failedActionLog` | `ActionMiss[]`, optional | The first 200 actions counted in `actionsFailed` (dead clicks: the control was on top and the action still failed), in order. |

`ariadne summarize` lists both, plus the states whose title or a heading reads as an error screen (404,
500, an error boundary) with the performed actions that led there.

At the end of every session the crawler logs what it has on images, timeouts and pauses (review F5),
and the run queue logs the same for the member after each chunk:
`captures: 31 states: 1 without an image, 2 with a viewport-height image only; 3 page timeouts; paused
12 s this session (the process itself 10 s)`.

#### Page timeouts (t-042)

A page that does not load, or a screenshot that does not finish, costs one state or edge, never the
session. **PageTimeout** is `{ kind, cause?, stateId, action, url, at, message }`:

| Field | Type | Meaning |
|---|---|---|
| `kind` | `'navigation' \| 'screenshot' \| 'page'` | `navigation`: loading a state's entry URL, a replayed or performed `navigate` action, or the start page for a version check timed out, failed at the network level (`net::ERR_*` other than our own `ERR_BLOCKED_BY_CLIENT`, or a crashed page) or was interrupted by another navigation (Playwright's `Navigation to "<url>" is interrupted by another navigation to "<url>"`, a load the old page still had pending). `screenshot`: the state's capture timed out (30 s), or its page died or wedged during it; the state is kept with `screenshot: null` and a `screenshotNote`, or, when only the full-page shot timed out and the viewport-height shot after it (taken in the fresh page) worked, with that image and a note saying so. That second shot, its reload of the state's URL and its settle are recorded as a page timeout of their own when they time out or the page dies (`kind: "screenshot"`, `action: "viewport-height shot in a fresh page"`). `page`: any other page timeout while a state was explored, or the page died or wedged then; its exploration ends there. |
| `cause` | `'crashed' \| 'closed' \| 'stuck'`, optional | Set when the page itself failed, not a load: `crashed`, its renderer died; `closed`, it closed by itself; `stuck`, a page call did not settle within its bound: 60 s (`PAGE_STEP_TIMEOUT_MS`) for a call with no timeout of its own (an evaluate, a DevTools send), its own timeout plus 15 s (`PAGE_STEP_GRACE_MS`) for one that has one (a navigation, a click, a load wait). Absent for an ordinary timeout. Never recorded while a stop is due (a stop request, a signal, the session limit): a page that fails then ends the session instead, as a cut-short step. |
| `stateId` | `string \| null` | The state being reached, recorded or explored (for a replayed action, its source state). |
| `action` | `string \| null` | The edge's action label for a replayed or performed action (`"app version check"` for the start-page version check), else `null`. |
| `url` | `string` | The URL being loaded, or the page's URL. |
| `at` | `string` | ISO time. |
| `message` | `string` | The error's first line, at most 300 characters. |

After each one the crawler closes the page (it waits at most 10 s) and opens a fresh one with every
page-level safety layer (the redirect-hop check, no prerendering, dialogs dismissed) before it loads
anything; the context-level layers (routes, init scripts, the browser-wide request check) are never
touched. A timed-out `page.screenshot` leaves its capture running in the renderer, and that page's
next navigation waits for it: on flayr a 30 s capture timeout on a 54,566 px page was followed by a
30 s `page.goto` timeout on the same page. A page still closing when the fresh one opens (after
10 s) is left out of the popup and new-tab accounting and its events are ignored, so its aborted
navigations never become edges.

**Dead or stuck pages (dead-page triage, 2026-12-03).** Every call the crawler awaits on the page,
an element of it or a DevTools session to it is raced against three things: the page dying (its
renderer crashed or it closed), a bound (the call's own timeout plus 15 s, or 60 s,
`PAGE_STEP_TIMEOUT_MS`, for a call that has none), and a stop. A raw DevTools send to a page whose
renderer is gone never answers, and on flayr one (the screenshot's mask check) held a session for
good, past the session limit, a cancel and SIGTERM. Now a page that dies or wedges ends that step as
a page timeout with its `cause`: the state being recorded is kept with what was collected (a capture
leaves `screenshot: null` and a `screenshotNote`), the state being explored stays queued, and the
crawl goes on in a fresh page. A fresh page that cannot be opened ends the session `interrupted`
(`page recovery failed after ...: ... (resume to continue)`) with a valid checkpoint. A stop request,
the session limit or the time budget arriving during a step ends the session within about a second
(`PAUSE_SLICE_MS`): the state being explored stays at the head of the frontier with its untried
actions, the checkpoint is written, and the session-end app version check runs on a fresh page
(the old one may be dead or wedged; only a stop request cuts that check, and each of its steps is
bounded). A page that fails while a stop is due records nothing (no `cause: "closed"` from a page
closing under SIGTERM): the browser is launched without Playwright's own SIGINT, SIGTERM and SIGHUP
handlers, so the crawler owns shutdown on all three, as a stop request. A browser that does not close
within 30 s is logged and its process killed (by the pid the browser reported at launch, only while it
is still this process's child), so a queue worker that never exits does not collect them. The run
queue's version probe is bounded the same way: every step of it is raced against its bound and the
worker's stop, and a probe that is cut is a version that could not be read. It loads the start page
as the crawler does (to `domcontentloaded`, then a `load` wait that may fail), so a page whose `load`
comes late reads fine (review round 2, N2). A running queued job records its worker's boot id, pid start
time and pid namespace (`JobStatus.pidBoot`, `pidStart`, `pidNs`, additive): `queue list` marks it
orphaned only when the worker is visibly gone from here (its pid dead, or alive with another start time)
and its heartbeat is over 30 s old; a worker in another pid namespace or boot is left to the 10-minute
stale rule. A job file without them is judged by its pid alone, as before.

Reaching a state tries its entry URL twice, then replays the action that first led to it. A replay
that works clears the entry URL only when a try loaded another state or the URL is blocked; tries
that only timed out keep it. A replayed `navigate` action whose load times out is recorded with its
source state and action label, and the replay fails. When reaching a state (at the start of its
exploration, or again between two of its actions) ends in a page timeout, or a page timeout cuts its
exploration short, the state is not explored: it stays in the frontier, every action it has not tried
still pending, and is tried again, from its first action, once 3 (`TIMEOUT_RETRY_SPACING`) other
states had their turn, so a few slow minutes cannot use up its attempts back to back. When every
queued state is waiting, the one whose wait ends first is next (ties in frontier order): two such
states take turns, and a single one is tried at once. The spacing is per session; a resume tries it in
frontier order. After 3 (`MAX_STATE_TIMEOUT_ATTEMPTS`) confirmed attempts, counted over every session
in `CheckpointV2.timeoutAttempts`, it is given up (`stats.givenUpStates`, `stats.unreachableStates`)
and the crawl moves on. An attempt is confirmed once a page has loaded after its last timeout (at once
when one did within the attempt, such as the parent a replay went through, or the start-page check
below); until then it is unconfirmed, and a state whose third attempt is unconfirmed is given up only
when the next page loads. Only confirmed attempts are written to the checkpoint: a session that ends
for any reason (a stop request, the session limit, the chunk cap, an error, the stop below) while an
attempt is unconfirmed does not carry it over, and the next session tries that state as if the attempt
had not happened. A state that cannot be reached for any other reason counts in
`stats.unreachableStates` at once, as before.

**Known limit.** The start page of a new snapshot is loaded once, before any state exists: a timeout
there still ends the session as an error (`stopReason` `error: page.goto: Timeout ...`), and a queued
job fails `internal`. Re-adding the set retries it.

**The start-page check.** `MAX_CONSECUTIVE_PAGE_TIMEOUTS` (5) page timeouts with no page load
succeeding between them are either the app being down or one part of it hanging: two states whose
pages will not load plus one more failure, or a single state three levels into a section that hangs
(its entry URL twice, its parent's twice, its grandparent's once). At the fifth, before anything
stops, the crawler loads the start page once, in a fresh page opened like every other (every
page-level safety layer, robots.txt, the polite delay): one GET of the start URL, nothing is pressed.
The check is logged, not counted in `stats.pageTimeouts`.

- **The start page loads** (it answers below HTTP 400): the app is up, and the session goes on. The
  run of timeouts is over (the count starts again at 0), the attempts charged during it are confirmed,
  and the attempt at the state being reached ends there, charged as a confirmed attempt. A state in a
  hanging section is therefore given up after 3 attempts (at most 15 timeouts and 3 start-page loads,
  spaced as above) and the crawl explores the rest of the app; every other state queued in that
  section costs the same. When the fifth timeout was not part of reaching a state (the navigation of
  an action being tried, a screenshot, the periodic app version check), that one step fails as any
  timed-out step does and the exploration goes on. Before this check (final review of t-042,
  2026-12-01) a state in a hanging section stopped every session without being charged, at the head
  of the frontier, and the rest of the app was never crawled.
- **It does not load** (a timeout, a blocked or failed navigation, HTTP 400 or above, a start URL
  robots.txt now disallows, or a stop request during the check's delay): the session ends, resumably:
  `status: 'interrupted'`, `stopReason` `page timeouts: 5 in a row, the last a <kind> timeout at
  <url> (resume to continue)`. The state being explored stays queued, unexplored, ahead of everything
  but the states that were waiting out their retry spacing (a resume does not hold those back); the
  session is not a finished chunk, and the run queue fails the job `internal` with that message. The
  attempts charged during that run of timeouts (unconfirmed: no page loaded after them) are refunded,
  so an outage never uses up a state's attempts and a resume once the app is back tries every state
  as if the outage had not happened.

At the default `navigationTimeoutMs` (30 s) five timeouts are about 2.5 minutes without a page, and
the check adds at most one more navigation timeout. 5 is a constant, not a config field. A browser
that is gone still ends the session as an error.

**Known limit.** The check trusts the start page. One that still answers while the rest of the app
is down (a static or cached landing page in front of a backend that hangs) reads as the app being up:
the session goes on, and the states tried during that outage use up their attempts.

#### Page reloads under the crawler (t-056)

A page can replace its own document while the crawler is on it: an app that reloads its pages onto a
new build after a redeploy, or a late redirect. The page call under way then fails. Playwright 1.64.1
words it "Execution context was destroyed, most likely because of a navigation" (also "Frame was
detached", and `page.content`'s "Unable to retrieve content because the page is navigating and
changing the content."; Chromium's own "Cannot find context with specified id" is matched too). On
flayr this ended a chunk as an error (`page.evaluateHandle: Execution context was destroyed, ...` in
the control lookup of an action), and the job failed `internal`. It now costs one action or one
attempt at a state, never the session, and it is recorded as its own kind, not as a page timeout.
**PageReload** is `{ during, stateId, action, url, at, message }`:

| Field | Type | Meaning |
|---|---|---|
| `during` | `'action' \| 'settle' \| 'version-read' \| 'screenshot' \| 'explore'` | What the crawler was doing (below). |
| `stateId` | `string \| null` | The state being reached, recorded or explored. |
| `action` | `string \| null` | The edge's action label for `action` and `settle`, else `null`. |
| `url` | `string` | The page's URL. |
| `at` | `string` | ISO time. |
| `message` | `string` | The error's first line, at most 300 characters. |

- `action`: the page reloaded while the control of an action was looked up, so nothing was pressed.
  The state is reached again in a fresh page and the action tried again, up to 2 more times
  (`MAX_RELOAD_RETRIES_PER_ACTION`), each time judged on the page as it is then (below). A third reload ends the attempt at the state: it stays queued
  with every untried action, spaced and counted exactly like a state lost to a page timeout
  (`TIMEOUT_RETRY_SPACING`, `MAX_STATE_TIMEOUT_ATTEMPTS`, `CheckpointV2.timeoutAttempts`). A page that
  reloads itself on every visit is therefore given up after 3 attempts of 3 tries
  (`stats.givenUpStates`, `stats.unreachableStates`) and the crawl moves on.
- `settle`: the page an action led to kept reloading while it was collected (the collect is tried 4
  times). Nothing of that page is recorded and the action is not tried again; the state's next action
  follows. The source state is not charged.
- `version-read`: the page reloaded under the read of its app version. Nothing is recorded from what
  was collected before. When that read followed an action, **the action is performed a second time**
  (once per action), exactly as after a start-page version check (t-044): the state is reached
  again, and a control that was already pressed is pressed again. The repeat is judged on the page as
  it is then (below). When the read followed reaching a state, the state is reached again.
- `screenshot`: the page's own document was replaced during a state's capture. That is the capture
  finding the main document another one after the shot (it logs `no screenshot for <id>: a masked
  element or its document changed during the capture`; a masked element that merely moved gives the
  same line but is no reload and records nothing here), or a page call of the capture failing as
  above while the main document is another one afterwards (or no longer answers within 1 s). A child
  frame that detaches or navigates during the capture fails with the same words (`page.screenshot:
  Frame was detached`) and is not a reload: no image, nothing recorded here, no version read. The
  state is kept with `screenshot: null`, as before, and the page is not replaced.
- `explore`: anywhere else while a state was reached or explored (the control lookup of a replayed
  action, a collect that kept failing on the state's own page). The attempt at the state is over, as
  for `action` past its retries.

Except for `screenshot`, the crawl goes on in a fresh page opened like every other (every page-level
safety layer, before it loads anything), because the old one may be reloading still. The crawler
first waits, at most 1 s, until the old page answers from its new document: Chromium loses a close
that races the commit of a navigation, and the page would stay open until the browser closes. A
page that does not answer (it is reloading still) is not waited for longer than 1 s more. Any page
that is still open after that is asked to close again between two states (the browser is asked
directly, at most 3 more times per page): by then the crawler has another page and every navigation
of the old one is aborted, so it has stopped replacing its document and the close holds.
Reaching the state again is the usual load of its entry URL (or the replay): GET requests only, and
an action is only ever performed after its control was found again and judged.

**An action is judged on the page as it is when it is performed.** Candidates are judged when a
state is collected, but a control is also pressed later, on a page that was loaded again: the retry
after a reload, the repeat after a version check, every remaining action once the state was reached
again, and the replay of the action that leads to a state. That page may be another build's, and
the lookup of a recorded control falls back to the control at the same CSS path and role, whatever
its name. So the one place that presses anything (`perform`) asks the collector for the element
together with its control record as it is now, and applies what a first attempt applies:

- the safety rules on that record: a control that is risky now is not pressed, and is mapped as the
  blocked edge any unpressed risky control gets (from the state, `activated: false`, its `risk`,
  `targetUrl` and reason; its `controlKey` is the live control's, which the state's recorded
  `controls` may not hold when the page changed under it);
- `excludeRoutes` and robots.txt on a link's present target: not followed, mapped as the `excluded`
  or `robots` edge;
- on a press that is not a first press (the table below): a fallback match under another accessible
  name is not the recorded control, and is not pressed. Names are compared case-folded, with
  whitespace collapsed and every run of digits as one placeholder: "Inbox (3)" and "Inbox (12)" are
  the same control, "Show details" and "Delete account" are not;
- a control that is disabled or hidden now, or no longer one to click, select or type into: not
  pressed.

A refusal is a failed action (`x <label>: not pressed: ...` in the log, `stats.actionsFailed`); a
refused replay makes its state unreachable. Before this check (review of t-056, 2026-12-01) all four
paths pressed whatever the fallback found: with the app redeployed mid-chunk under `warn`, a link
whose place held "Delete account" on the new build was clicked.

| Press | Safety rules, `excludeRoutes`, robots.txt, still a candidate | Name rule |
|---|---|---|
| First press: the candidates were collected in this exploration of the state (re-reaches between its actions included), and no page reloaded under the crawler and no version check moved the page since | yes | no |
| Retry after a reload under the crawler | yes | yes |
| Repeat after a version check moved the page (t-044) | yes | yes |
| Any later action of the state once either of those happened | yes | yes |
| Replay of a recorded action to reach a state | yes | yes |

A first press goes without the name rule so that a label that changes between the collect and the
press (a counter, a clock) does not cost the control; the element pressed was still judged by every
other rule. On the other presses a control whose label changed by more than its numbers is not
pressed, so a state reached only by replaying such a control counts as unreachable.

**The app version is read at once.** A page reloading itself is a strong sign of a redeploy, so after
every recorded reload the start page's version is read before the next action (or the next state),
not at the next periodic check, and `queue.appVersionChange` applies as to any other change
(`via: 'page-reload'`, `url` the page that reloaded): `warn` records it and goes on, `refuse` ends
the session with stale-graph before anything of the new build is recorded. At most 20 such readings
per session; past that a page that keeps reloading costs no more start-page loads (the gate on every
page and the periodic check still apply). A reading that fails (the start page does not load, or its
version cannot be read) does not answer the reload: it is made again before the next action or
state, within the same 20, so `refuse` does not record on past a redeploy because one load failed.
A reload that ends the last state of a session is followed by no reading: nothing is recorded after
it, and the run queue reads the version before the next chunk.

**Not a page timeout.** A reload is counted in `pageReloads`, never in `pageTimeouts`, and neither
adds to nor resets the count behind the `MAX_CONSECUTIVE_PAGE_TIMEOUTS` stop. That stop asks whether
the app is down, and a page that was just served again says it is up; the loops a reload could cause
are bounded by the two caps above instead. An attempt lost to a reload is confirmed at once (the page
did load), unless a run of timeouts is under way.

**Known limits.** A closed page, context or browser is not a reload and still ends the session as
an error. So does a start page that reloads under its first collect, before any state exists (as
for a start-page timeout). An error from the click, select or fill itself is left as it was (the
action failed, the state is checked again): the action may have caused the navigation. The match is
by Playwright's wording, which it gives to every evaluate that lost its context, so outside a
capture a page call that fails that way for another reason is handled as a reload too (the crawl
goes on in a fresh page and reads the version once). A page whose close is lost four times stays
open, with its navigations aborted, until the session ends.

#### App version during a session (t-044)

The run queue reads the app version before each chunk (t-031). The crawler also reads it during the
session, with the same page script (`src/crawl/app-version.ts`: the app-version / version / build-id
meta, Next's buildId, a Vercel `dpl=` id):

- on every page it is about to record from (a state it reached, and each action's result unless the
  action left the state unchanged). The same version confirms the build; a page without one says
  nothing. Another version is checked on the start page (the page the queue's probe reads): if the
  start page has it too, the build changed; if not, it is another app on the origin, and that version
  is ignored from then on. A start-page check moves the page, so the state is reached again and the
  action performed again;
- on the start page once `APP_VERSION_CHECK_EVERY_STATES` (10) states were recorded since the build
  was last confirmed (between two explores);
- on the start page at session end, when states were recorded since the build was last confirmed;
- on the start page of a new snapshot, against the version the run queue admitted the chunk on;
- on the start page at once, when a page reloaded by itself under the crawler (triage t-056,
  [Page reloads under the crawler](#page-reloads-under-the-crawler-t-056)).

A session's reference version is the one the run queue's probe read just before it
(`CrawlOptions.expectedAppVersion`). A manual `--resume` takes the version the snapshot last recorded
on (`CheckpointV2.appVersion`, always read from the pages) and reads the start page first, so a
redeploy between two manual sessions is caught before anything is recorded (`via: 'session-start'`).
A checkpoint without `appVersion` (written before t-044, or no page carried a version) seeds the
reference from that first start-page reading instead, never from `snapshot.appVersion`: that may be
an `--app-version` label, which is not a version a page reports, and a label against a page's version
would read as a change. A redeploy between such a checkpoint's session and the resume is therefore
not detected (the run queue's own check between chunks still applies). A new snapshot
uses its own first reading of the start page. Each change is
recorded as an **AppVersionChange**:

| Field | Type | Meaning |
|---|---|---|
| `from` | `string` | The version the session recorded on until then. |
| `to` | `string` | The version the start page reports now. |
| `detectedAt` | `string` | ISO time. |
| `session` | `number` | `CheckpointV2.chunk.index` of the session (0 in bounded and flows mode). |
| `via` | `'page' \| 'periodic' \| 'session-end' \| 'session-start' \| 'page-reload'` | How it was seen (the five bullets above). |
| `url` | `string` | The page that showed `to` (the start URL for the start-page checks; for `page-reload`, the page that reloaded). |
| `confirmedStates` | `number` | The state count at the last reading that confirmed `from`: `states[0..confirmedStates)` were recorded on `from` (states are recorded in order, and a deployment only moves forward in time). |
| `suspectStates` | `string[]` | Ids of the states recorded after that reading and before the change was seen. Their pages carried no version, so they may belong to either build. Empty when every page carries the version. |
| `action` | `'warn' \| 'refuse'` | `queue.appVersionChange` in force (default `warn`). |

With `refuse` the session ends at once, before anything else is recorded: `status: 'interrupted'`,
`stopReason` `app version changed during the session (<from> -> <to>, seen ...); queue.appVersionChange
is "refuse"`, not a finished chunk, and the state being explored stays queued. A queued job then fails
`stale-graph`, and `ariadne crawl` exits 1 with the stop reason. On an app whose pages all carry the version (flayr's `dpl=`), no state of the new build
is ever recorded and `suspectStates` is empty; otherwise the suspect states are marked, never rolled
back. With `warn` the crawl goes on: states from `confirmedStates + suspectStates.length` on were
recorded on `to`, and `snapshot.appVersion` keeps its first-run value. A manual crawl applies the same
setting.

### State

| Field | Meaning | Filled by |
|---|---|---|
| `id` | Signature (16 hex chars). The same screen state gets the same id across runs. | v1 |
| `url` | URL when first seen. | v1 |
| `route` | Normalized route (see Signature), e.g. `/u/:id/posts?tab=media`. | v1 |
| `title`, `headings` | Document title and up to 10 h1/h2 texts. | v1 |
| `dialogs` | Accessible names of open modal dialogs. A modal is its own state. | v1 |
| `selectedTabs` | Names of selected `role=tab` elements. Each tab is its own state. | v1 |
| `depth` | Discovery depth: the min hops from the start state found so far over traversable edges (`isTraversable` in `src/measure/graph.ts`: `to != null` and `note` null (performed), `'inferred-from-href'` or `'new-tab'`; `activated` is not required). When the crawl records a shorter way in, `depth` is lowered and the decrease propagates through the known traversable edges (D10). `parent` and `via` keep the first discovery path, which can be longer than `depth`. A lowered depth never clears `depthCapped`. In a bounded crawl without priorities this is the BFS depth (BFS never finds a shorter path later). The scored Levels value is `levels.minSteps`, recomputed at measure time from the whole graph ([measure.md](measure.md#levels)); on a finished graph it agrees with `depth` over the edges the crawl recorded. `levels.discoveryDepth` shows this field, informational only. | v1. Redefined by `depth-semantics-best-first` (2a) |
| `entryUrl` | URL that reproduces the state on a fresh load, or `null` if it is reachable only by replay. | v1 |
| `parent`, `via` | The state and action (`ActionRef`) that first reached this state. Replay = reach(parent) + via. Never rewritten when `depth` falls: this path is known to replay. A replay chain longer than `budget.replayChainLimit` (default 10; in bounded mode never below `maxDepth + 2`) makes the state unreachable. | v1 |
| `textLength`, `pageHeight` | Body text length and document height (px). Rough "weight" measures. | v1 |
| `wordCount` | Optional. Words of visible body text: `innerText` tokens that hold a letter or digit. Absent in snapshots taken before the merge of main; `ariadne digest` then estimates words as `textLength / 6`. | merge of main (PANT-1388, D13) |
| `sectionCount` | Optional. Visible landmarks and sectioning elements (`header`, `nav`, `main`, `aside`, `footer`, `section`, `article`, `form` and their ARIA roles), or the number of visible h2/h3 headings if that is larger. A separate count from `landmarks` (which lists landmark regions with their names and boxes). Absent in snapshots taken before the merge of main. | merge of main (PANT-1388, D13) |
| `controls` | Every interactive control on the screen (Control, below). | v1 |
| `discoveredAt` | ISO time. | v1 |
| `explored` | The crawler finished with this state: every candidate action was tried, capped by `maxActionsPerState`, or cut off by the depth cap. | v1 |
| `actionsCapped` | Candidate actions skipped by `maxActionsPerState`. | v1 |
| `depthCapped` | `boolean`, never null. True when bounded mode's `maxDepth` stopped expansion of the state: the crawler reached it and recorded its controls and blocked edges, but tried none of its actions. False otherwise, and false on a state that is new or was unreachable. Set on the state's `depth` when it was explored; a later shorter path lowers `depth` but never clears `depthCapped` (the state is not re-explored, so it was never expanded). Never set in `full` or `flows` mode, where `maxDepth` is only a priority penalty. | `schema-v2-contract` (1a). `depth-semantics-best-first` (2a) keeps it correct per mode. |
| `screenshot` | `Screenshot \| null`: the full-page shot of the state. `null` when screenshots are off, the state's route matches `excludeRoutes`, or the capture failed (the crawl goes on); then there is no image file for the state either. | `screenshot-capture` (1a) |
| `screenshotNote` | Optional `string`: why `screenshot` is `null` or covers less than the page, when the crawler knows. The capture's first error line when it failed or was cut off (`the page's renderer died during the mask check`, `the screenshot did not settle within 35 s` (the shot's own bound: its 30 s timeout plus 5 s), `page.screenshot: Timeout 30000ms exceeded.`, ...), `its route matches excludeRoutes`, `shot at viewport height in a fresh page: the full-page shot did not finish within 30 s` (an image), or `no image: the full-page shot did not finish within 30 s, and the viewport-height shot in a fresh page failed: <why>` / `... was not taken: <why>` (none; for example the URL shows another state when loaded again). A state of a checkpoint written before review round 2 that has no `screenshot` key at all is resumed as `screenshot: null` with `no image: the capture failed (...)`. `screenshot` is never missing. Absent otherwise, and on every state of an older snapshot. Not in `graph.sqlite`. | dead-page triage (2026-12-03) |
| `landmarks` | `Landmark[] \| null`: the ARIA landmarks on the screen, non-hidden only, in document order. `Control.landmark` and `Control.navLandmark` index into this array. Always an array (possibly `[]`) from the collector; `null` only in snapshots taken before it reported landmarks. Detection rules: [Structure facts](#structure-facts-collector-rules). | `collector-structure-facts` (1b) |
| `stepMarkers` | `StepMarkers \| null`: signs that the screen is one step of a sequence. Always an object from the collector; `null` only in snapshots taken before it reported them. | `collector-structure-facts` (1b) |
| `styles` | `StyleSample \| null`: computed style values in use. Filled, from the same collect.js pass as the state's controls, when `quality.axe` is on (default: on); `null` when `quality.axe` is off (whatever `quality.facts` says). | `quality-facts-collector` |
| `contrastSamples` | `ContrastSample[] \| null`: text colour pairs from axe `color-contrast` (violation nodes with axe's resolved `fg`/`bg`, then needs-review nodes with `bg: ""`); see ContrastSample. Filled when `quality.axe` is on (default: on); `null` when off, when axe was skipped (the page was replaced or reloaded during capture) or when the axe run failed (`audits.engines.axe.error` says why). | `quality-facts-collector` |
| `audits` | `StateAudits \| null`: in-page WCAG 2.2 AA axe engine results (`engines.axe`, `rawPath: null`, `engines.ibm: null`) and contrast failure summary (`contrast`). Filled after screenshot capture when `quality.axe` is on (default: on); `null` when off or skipped. A failed or timed-out axe run keeps the state: `engines.axe.error` is set, `violations` is `[]` and `contrast` is `null`. No `audits/` folder is written. | `quality-facts-collector` |
| `authCheck` | Optional `{ checked, signedIn, org, note? }`: what the live Clerk guard saw on this state before it was recorded. `checked: true` with `signedIn` and the active `org` (`null` = none); `checked: false` only on a page of `role.signIn.noClerkPaths` without Clerk (`signedIn` and `org` null, `note` says why). Present on every state of a crawl with the guard on; absent otherwise and in older snapshots. Not in `graph.sqlite`. | D16 review (2026-12-04) |

**Coverage (the one rule).** Every reader that asks "how much of this state did the crawl see?"
uses these three cases and no other:

```
unexplored = !explored
partial    = explored && (actionsCapped > 0 || depthCapped)
complete   = explored && actionsCapped == 0 && !depthCapped
```

A depth-capped state has `explored: true`, `actionsCapped: 0` and only blocked outgoing edges.
Without `depthCapped` it would read as complete and could be counted as a dead end. It is partial.

**Screenshot.** `path` is relative to the run directory.

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `path` | `string` | `screens/<stateId>.webp` or `screens/<stateId>.png`. | `screenshot-capture` (1a) |
| `kind` | `'full-page' \| 'viewport'` | `full-page`: the whole document, not only the first viewport. `viewport` (crawl follow-ups, review F7): the viewport-height shot taken in a fresh page after the full-page shot timed out. Snapshots written before label that shot `full-page`, with a `screenshotNote` starting `shot at viewport height`; readers take it as `viewport` (`screenshotKind` in `src/crawl/screenshot.ts`); nothing is rewritten. | `screenshot-capture` (1a) |
| `format` | `'webp' \| 'png'` | `png` when `pageHeight` is above 16383 px, the WebP size limit. | `screenshot-capture` (1a) |
| `width`, `height` | `number` | Image size in CSS px (`scale: 'css'`), so boxes map onto the image 1:1. | `screenshot-capture` (1a) |
| `scrollX`, `scrollY` | `number` | Scroll position at capture. Boxes stay in page coordinates. | `screenshot-capture` (1a) |

There is no `masked` or `truncated` field, on purpose. Truncation is derivable: a shot is cut short
when `Screenshot.height < State.pageHeight`. A mask failure stores `screenshot: null`, so a non-null
screenshot always had the full mask set applied (password fields, `signature.ignoreSelectors`
regions, the configured mask selectors and typed fields, with no masked element in a closed shadow
root and nothing masked moving during the shot).

How a shot is taken (`src/crawl/screenshot.ts`):

- **Moment.** A state is shot once, when it is first added, straight after the final collect that
  produced its controls. Nothing touches the page in between, and the capture itself never clicks,
  focuses or scrolls. A state that is matched again, or merged as a near-duplicate, is not shot
  again, so `screens/` holds one image per state.
- **Coordinates.** The image starts at the top-left corner of the document, whatever the scroll
  position was, and one image pixel is one CSS px. `Control.box` is in the same page coordinates, so
  a box is the same rectangle in the image. `scrollX` and `scrollY` say which part was in the
  viewport: the fold is the rectangle `scrollX, scrollY, viewport.width, viewport.height`.
- **Format.** Lossless WebP (quality 100), or PNG when `State.pageHeight` is above 16383 px.
  CSS animations are finished or stopped for the shot (`animations: 'disabled'`).
- **Height cap.** The image is at most `screenshots.maxHeightPx` high (default 32000; it cannot be
  switched off) and at most 16383 px wide. A larger page is cut from the top-left corner.
- **Full-page timeout.** Every page is shot full page first, under the 30 s timeout. A full-page
  shot makes the browser lay out the whole document at once (`captureBeyondViewport`). Measured on
  dragon (2026-12-03): inside the crawler's own browser context, pages of 27,000 to 60,000 px of text
  shot full page in 1.4 to 4 s; in a plain Playwright page at 768 or 1440 px, wrapped text over about
  45,000 px did not finish within 30 to 60 s, whatever its shape (one text node, highlighted spans,
  `<br>` lines); flayr's 109,250 px `/docs/ai-assistants.md` (a text/plain page) took 232 s at 768 px.
  So no rule on the page's shape is applied in advance: only a full-page shot that times out is
  followed by one viewport-height shot (10 s timeout, `FALLBACK_SHOT_TIMEOUT_MS`), from the top of the
  document, which gets a `screenshotNote` saying so; `kind` and `format` are unchanged and the cut is
  derivable as above. The full-page timeout is recorded against the state (a screenshot page timeout)
  and the crawl goes on in a fresh page, since the timed-out capture may still be running in the
  renderer. Review round 2 (N1, N3): the viewport-height shot is taken **in that fresh page**: the
  state's URL is loaded again (robots.txt, the polite pause, every safety layer), settled, and shot only
  when it shows the same state (the same signature). It used to be taken in the renderer that had just
  timed out, which on a page that really grinds (flayr: 232 s) is still busy, so that shot timed out
  too, and the state was then stored without a `screenshot` key, which broke `graph.sqlite` at every
  session end and every resume. A page scrolled away from its top, or one that died during the shot,
  gets no second shot (the image must start at the document's top-left corner).
- **What a grinding page costs a chunk** (review round 2, N3). A page whose full-page shot does not
  finish costs, from the request for it to its state being recorded: the full-page timeout (30 s), the
  old page's close (up to 10 s, then it is left behind and asked again later; in both runs below Chromium closed it at once),
  the reload and settle of its URL in the fresh page, and the viewport-height shot. Measured on dragon
  (2026-12-04, `/v2/stuck/grind`, default timeouts): 32.5 s, with a 1440×900 image, when the fresh page's renderer is
  free (the flayr shape: only the page that took the full-page shot is busy) and 42.9 s, with no image, when the
  page grinds on every shot (the second shot times out at 10 s and is recorded as a second page
  timeout). Round 2 measured 40 to 55 s per such state before, ending without an image. In a 30-minute
  chunk, five such pages cost about 3 to 3.5 minutes and fifteen (a docs section) about 8 to 11 minutes;
  pages that shoot within the timeout cost nothing extra (27,000 to 60,000 px pages: 1.4 to 4 s).
- **Bounded steps.** Every step of the capture is raced against the page dying and a bound (the
  shot: its 30 s timeout plus 5 s; the viewport-height shot after a timeout: 10 s plus 5 s; every
  other step 60 s). A capture the crawler gave up on writes
  nothing, so a state recorded without an image never gets one later. The other way round too (review
  round 2, N6): a state that a stop drops while it is being added (the stop came due during the
  recovery after its shot timed out) leaves no image file behind.
- **Masks.** These are painted over in solid `#FF00FF`, in every frame and every open shadow
  root: `input[type=password]`, `[autocomplete~=current-password]`, `[autocomplete~=new-password]`,
  `[autocomplete~=one-time-code]` and `[autocomplete^=cc-]` (always on, no config removes them);
  every field the crawler filled through a `typing` rule, for as long as its document lives; the
  `signature.ignoreSelectors` regions; and `screenshots.maskSelectors`. Each selector is its own
  mask in each frame, so a configured selector only ever adds a mask and cannot change or remove
  another one. No selector reaches into a closed shadow root, so before each shot the crawler asks
  the browser (a DevTools `DOM.getDocument` with `pierce: true`) whether any mask selector matches
  inside one, or inside a root nested in one. If it does, the state gets no image at all. So
  "always masked" holds without exception: a stored image never shows a field of the always-on set
  unmasked.
- **Plain CSS only.** A configured mask selector must be CSS that the browser parses. Playwright
  selector syntax is refused: `>>` chains, engine prefixes such as `text=`, `xpath=`, `css=` and
  `internal:`, a leading `//` or `..`, and a leading quote.
- **Fail closed.** Nothing is stored when a mask selector is not plain CSS, a mask cannot be
  resolved, an element to be masked sits in a closed shadow root, or the capture fails or returns no
  readable image. Masks are placed a few ms before the pixels are read, so the crawler records, just
  before the shot, the frame set with each frame's URL, each frame's document identity
  (`performance.timeOrigin`) and scroll, and the rectangle of every element each mask matches. It
  reads them again just after. Any difference throws the image away: a frame that appeared, left,
  navigated or was reloaded at the same URL, a masked element that appeared, went, moved or was
  resized (a DOM insert or layout shift), or a scroll. Then `screenshot` is `null`, no file is left
  for the state, and the reason is in the crawl log. There is no retry without masks.
- **Excluded routes.** A state is never shot (`screenshot` is `null`, the reason is logged) when
  its own pathname matches `excludeRoutes` (the start URL, or a page reached by a redirect) or when
  the pathname of any frame on the page does, whatever the frame's origin: a cross-origin frame is
  tested by its URL's pathname too, so an excluded path on another host also blocks the shot.

**Landmark**

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `role` | `'banner' \| 'navigation' \| 'main' \| 'complementary' \| 'contentinfo' \| 'search' \| 'form' \| 'region'` | The landmark role, explicit or implied by the tag (rules below). | `collector-structure-facts` (1b) |
| `name` | `string \| null` | Its accessible name from `aria-labelledby` (the referenced text), else `aria-label`, else `null`. | `collector-structure-facts` (1b) |
| `box` | `Box` | `{ x, y, width, height }` in page coordinates. | `collector-structure-facts` (1b) |

**StepMarkers**

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `ariaCurrentStep` | `boolean` | An element with `aria-current="step"` is in the document. | `collector-structure-facts` (1b) |
| `text` | `string \| null` | The first match of `/Step\s+(\d+)\s+of\s+(\d+)/i` in `document.body.innerText`, whitespace collapsed, e.g. `Step 2 of 3`; `null` when there is none. | `collector-structure-facts` (1b) |
| `current`, `total` | `number \| null` | The two numbers of that match; `null` when there is none. | `collector-structure-facts` (1b) |
| `progressbar` | `boolean`, optional | A visible element with `role="progressbar"`, or a visible `<progress>`. Absent in snapshots taken before PANT-3229. | PANT-3229 |
| `stepList` | `boolean`, optional | A visible `ol`, `ul`, `role="list"` or `nav` that holds an `aria-current="step"` element, or whose `aria-label` (or first `aria-labelledby` target) matches `/\b(steps?\|progress)\b/i` and that has at least 2 `li`/`role="listitem"` items. Absent in older snapshots. | PANT-3229 |

**StyleSample.** Each record maps a computed value to the number of elements that use it.

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `sampled` | `number` | Visible elements sampled. | `quality-facts-collector` |
| `fontSizes` | `Record<string, number>` | e.g. `{ "16px": 30 }`. | `quality-facts-collector` |
| `fontFamilies` | `Record<string, number>` | Font family stacks. | `quality-facts-collector` |
| `textColors` | `Record<string, number>` | Text colours. | `quality-facts-collector` |
| `spacing` | `Record<string, number>` | Non-zero margin, padding and gap values. | `quality-facts-collector` |

**ContrastSample**

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `fg`, `bg` | `string` | Text colour and effective background colour, as axe resolved them (`#rrggbb`), or the computed `color` when axe gave no foreground. `bg` is `""` on every needs-review (axe `incomplete`) sample: axe could not settle one solid background (gradient, image, overlap, pseudo content). A colour that does not look like a colour is written as `""`. | `quality-facts-collector` |
| `fontSizePx`, `fontWeight` | `number` | Needed for the large-text thresholds. | `quality-facts-collector` |
| `box` | `Box` | Where the text is, in page coordinates. | `quality-facts-collector` |
| `controlKey` | `string \| null` | The `Control.key` of the control the text is in, with e-mail addresses and URL query strings redacted to `<redacted:` + 8 hex digits + `>` (`sanitizeQualityControlKey` in `src/crawl/quality-facts.ts`; a key with neither is unchanged). `null` when the text is in no control. | `quality-facts-collector` |

`contrastSamples` holds, in order, one sample per axe `color-contrast` violation node that has a box
(at most 200 per state, violations first), then one per needs-review node (`bg: ""`). Which samples
failed is told by `audits.contrast.failing[].sample`, never by the sample itself.

**StateAudits**

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `engines` | `{ axe: AuditEngineResult \| null; ibm: AuditEngineResult \| null }` | One result per accessibility engine. `engines.axe` is filled when `quality.axe` is on; `engines.ibm` is always `null` (IBM is not run). | `quality-facts-collector` |
| `contrast` | `{ wcag2Failures, apcaFailures, failing } \| null` | Contrast summary of axe `color-contrast`. `wcag2Failures`: axe's violation node count (every failing node, also those past the sample cap or without a box). `apcaFailures`: violation samples whose APCA Lc (computed in Node from `fg` and `bg`) is under 60, or 45 for large text (24 px, or 18.66 px at weight 700+); a sample whose `fg` or `bg` is empty or does not parse has no Lc and is never counted. `failing` lists `{ sample, wcag2Ratio, apcaLc }` for each violation sample whose Lc and WCAG 2 ratio (axe's, else computed from `fg`/`bg`) are both known; `sample` is an index into `State.contrastSamples`. Needs-review samples are never in `failing` or `apcaFailures`. `null` when the axe run failed. | `quality-facts-collector` |

**AuditEngineResult** and **AuditViolation**. How each engine's output maps to these is in
[Audit engine mapping](#audit-engine-mapping).

| Field | Type | Meaning | Filled by |
|---|---|---|---|
| `engine` | `'axe' \| 'ibm'` | Which engine. | Epic 2 (5a) |
| `version` | `string` | Engine version. | Epic 2 (5a) |
| `sec` | `number` | Seconds the engine took on this state. | Epic 2 (5a) |
| `violations` | `AuditViolation[]` | One entry per failed rule. | Epic 2 (5a) |
| `rawPath` | `string \| null` | Always `null` in `quality-facts-collector`: raw engine output is never written (`audits/` is not created) so page text and HTML snippets cannot leak from signed-in crawls. | `quality-facts-collector` |
| `error` | `string \| null` | Set when the engine failed or timed out. For axe in the crawler, one fixed string, never an engine or page message: `timed out` (past its 10 s bound), `page closed`, `axe failed`, or `invalid axe output` (the run's output failed validation). | Epic 2 (5a), `quality-facts-collector` |
| `rule` | `string` | The engine's rule id. | Epic 2 (5a) |
| `impact` | `'minor' \| 'moderate' \| 'serious' \| 'critical' \| null` | Severity, when the engine gives one. | Epic 2 (5a) |
| `count` | `number` | Elements that fail the rule. | Epic 2 (5a) |
| `boxes` | `Box[]` | Page-coordinate boxes of those elements. May be shorter than `count`. | Epic 2 (5a) |

### Control

| Field | Meaning | Filled by |
|---|---|---|
| `key` | `role\|name\|nth`: unique within the state. `nth` is the index among same role+name controls in DOM order. | v1 |
| `role` | ARIA role (explicit, or implicit from the tag). | v1 |
| `name` | Accessible name (approximation of the accname algorithm: aria-labelledby, aria-label, label, text, alt, title, placeholder). | v1 |
| `tag` | Lower-case tag name. | v1 |
| `selector` | `{ role, name, nth, testId, css }`, in order of preference: `getByRole(role, { name, exact: true }).nth(nth)` first, then `data-testid`, then the CSS path as a last resort. | v1 |
| `box` | `{ x, y, width, height }` in page coordinates (CSS px, scroll-independent). | v1 |
| `visibility` | `visible`, `folded` or `hidden` (not rendered, zero size, or `display:none`, `visibility:hidden` or `aria-hidden`). `folded` is the collector's legacy flag: see the fold rule below. | v1 |
| `disabled`, `inDialog` | Flags. | v1 |
| `href` | Resolved link target, if any. | v1 |
| `risk` | `null`, or why it is mapped but never pressed: a RiskKind (below). | v1 |
| `riskReason` | Human-readable reason, e.g. `name matches destructive pattern /publish/`. | v1 |
| `required` | `boolean \| null`: for a form field, true when it has the `required` property or `aria-required="true"`, else false; `null` for every other control (buttons, links, ...), so "not applicable" differs from "optional". | `collector-structure-facts` (1b) |
| `groupId` | `string \| null`: the innermost repeating container the control sits in, `list:n`, `table:n` or `grid:n` (n per kind, document order); `null` when it is in none. | `collector-structure-facts` (1b) |
| `landmark` | `number \| null`: index into `State.landmarks` of the innermost landmark that contains the control; `null` when none does. | `collector-structure-facts` (1b) |
| `navLandmark` | `number \| null`: index into `State.landmarks` of the nearest enclosing `navigation` landmark; `null` when there is none. | `collector-structure-facts` (1b) |

**Fold rule (one rule, pinned).** Fold facts are never captured or stored. Measure derives every
fold-scope leaf from the stored boxes and the snapshot's viewport. A control is in the fold when

```
visibility !== 'hidden' && box.y < viewport.height && box.x < viewport.width
```

(boxes are page coordinates). The stored `Control.visibility: 'folded'` stays as the collector
writes it (rendered, but starting below or right of the first viewport). It is the collector's
legacy flag, and no leaf reads it. The UI follows the same rule: State detail's fold line sits at
`Snapshot.viewport.height` on the full-page screenshot (boxes and image share page coordinates, so
it is placed at `viewport.height / Screenshot.height`), and its items list says "above the fold" by
the rule above. The UI never reads `Control.visibility: 'folded'` either; it reads `visibility` only
to leave `hidden` controls undrawn.

**RiskKind.** Why a control or edge is mapped but never activated:

| Kind | Meaning | Filled by |
|---|---|---|
| `destructive` | The name or target matches a destructive or action pattern (publish, pay, delete, …). | v1 |
| `outbound` | It leaves the app or starts third-party sign-in. | v1 |
| `form-submit` | A submit control inside a form. | v1 |
| `session` | It ends the session (sign out). | v1 |
| `download` | It downloads a file. | v1 |
| `robots` | A blocked-edge kind: robots.txt disallows the target. Never fetched and never traversed. | `robots-txt-respect` (1b) |
| `excluded` | A blocked-edge kind: the target's pathname matches `excludeRoutes`. Never fetched and never traversed. Filled: `explore()` records one per non-risky link to an excluded route. | `excluded-route-edges` (1b), filled |

#### Structure facts (collector rules)

`src/browser/collect.js` records these as raw facts; nothing is derived in the collector (counts,
clusters and features are computed later, in `src/measure`). They are stored facts, not signature
inputs: the state signature (`src/signature.ts`) does not read them, so state ids do not change.
The collector is read-only: it never clicks, focuses, scrolls or changes the DOM.

- **Landmarks** follow the HTML-AAM mapping. An explicit `role` decides: a landmark role makes the
  element that landmark, any other role makes it none (`<header role="presentation">` is no banner,
  `<form role="search">` is a search). Without a role: `header` is `banner` and `footer` is
  `contentinfo` unless inside `article`, `aside`, `main`, `nav` or `section`; `nav` is
  `navigation`, `main` is `main`, `aside` is `complementary`, `search` is `search`; `form` is `form`
  and `section` is `region` only with an accessible name (`role="form"` and `role="region"` too).
  Hidden elements (the collector's `isHidden`: not rendered, zero size, `aria-hidden`, `inert`,
  inside a closed `details`) are skipped. Order is document order; `box` uses the same
  page-coordinate convention as `Control.box`.
- **`landmark` / `navLandmark`** walk the control's ancestors: `landmark` is the first one that is
  in `State.landmarks`, `navLandmark` the first one that is a `navigation` landmark. A nav link has
  `landmark === navLandmark` (unless a nested landmark sits inside the nav).
- **`groupId`**: `ul`, `ol` and `role="list"` are `list`; `table` and `role="table"` are `table`;
  `role="grid"` is `grid`. An explicit role decides here too (`<table role="grid">` is a grid,
  `<ul role="tablist">` and `<table role="presentation">` are no group). `n` counts every container
  of that kind in document order, hidden ones included, so an index does not shift when something
  is shown or hidden. The innermost container wins.
- **`required`**: a control is a form field when its role is not `button` and it is an `input`,
  `select` or `textarea`, or its role is `textbox`, `searchbox`, `combobox`, `listbox`, `checkbox`,
  `radio`, `spinbutton`, `slider` or `switch`. `<input type="submit">` has role `button`, so `null`.
- **`stepMarkers`**: rules in the StepMarkers table above. It never parses anything but the
  `Step n of m` pattern.

### Edge

| Field | Meaning |
|---|---|
| `from` | Source state id. |
| `to` | Target state id, or `null` for blocked, outbound and budget edges. |
| `action` | `{ type: click\|select\|type\|navigate, controlKey, value }`. `value` is the option for select, the text for type, the URL for navigate, and the link href for a link click. It only ever holds a value from the tracked config's typing rules. A sign-in value comes from the secret store (`ARIADNE_HOME/secrets/`), never from config, and is never written to `graph.json`, SQLite or a checkpoint: an action that typed a secret is stored with `value: null`. |
| `label` | e.g. `click button "Open menu"`, `select combobox "Region" = "eu"`. |
| `activated` | `true` if the crawler really performed the action. |
| `risk` | A RiskKind, as for Control. Also `outbound` for activated actions that left the app. |
| `targetUrl` | Where a blocked, outbound or budget edge goes, if known. |
| `note` | See below. |

**Edge notes:**

| `note` | `activated` | Meaning |
|---|---|---|
| `null` | true | A normal transition. |
| a risk reason | false | A risky control (`risk` set). Mapped, never pressed. |
| `inferred-from-href` | false | A link to the entry URL of a known state. The target is certain, so it was not clicked again. |
| `new-tab` | true | The action opened a new tab (closed at once). Since `robots-txt-respect` the popup is never loaded: `targetUrl` is the URL it tried to open. |
| `left-app` | true | The action navigated off the allowed origins. The crawler went back. |
| `non-html: <type> <path>` | true | `risk: 'outbound'`, `to: null`. The action led the main frame to a document that is not HTML: its response's Content-Type is set and is neither `text/html` nor `application/xhtml+xml` (a Markdown file, text, a PDF). `<type>` is that media type (lower case, without parameters), `<path>` the document's path (no query); `targetUrl` is its URL. Refused at the response-headers stage, never loaded: no state, no auth-guard verdict, the session goes on and the crawler goes back to the source state. A response without a Content-Type is judged as a page. Recorded like `left-app`: never traversable, never drawn. Since the crawl follow-ups (F11). |
| `budget:max-states` / `budget:per-route` | true | It led to a new state that was not recorded because of a cap. |
| `excluded: matches excludeRoutes /<pattern>/` | false | A link whose href pathname matches an `excludeRoutes` pattern (`risk: 'excluded'`, `to: null`, `targetUrl` the href; the note names the first matching pattern). Never clicked, fetched or traversed. Config wins over robots.txt: such a link gets this edge, not `robots:href`. A risky control keeps only its risky edge. Since `excluded-route-edges` (1b). |
| `robots:href` | false | A link whose href robots.txt disallows (`risk: 'robots'`, `to: null`, `targetUrl` the href). Never clicked. |
| `robots:aborted-navigation` | false | The action started a main-frame navigation that the interceptor aborted for robots.txt (it failed with `net::ERR_BLOCKED_BY_CLIENT`). `targetUrl` is the aborted URL. Not counted in `stats.actionsFailed`. |
| `robots:redirect` | false | The action's navigation redirects to a URL robots.txt disallows. The hop was refused at the response-headers stage (CDP), before that URL was requested. `targetUrl` is the disallowed URL. |
| `blocked:redirect` | false | `risk: 'outbound'`. The action's navigation redirects to a hop safety refuses (`blockRequestPatterns`, `egressAllowed`), or is a non-GET navigation answered with a 307/308. Aborted before that hop was requested; `targetUrl` is the hop. |
| `robots:soft-navigation` | false | After the action (checked right after it and again after the page settled), `page.url()` was a URL robots.txt disallows: a pushState or client-side route, which sends no navigation request to abort, or a server redirect. The new state is discarded without being recorded or shot, and the crawler returns to the source state. |

Actions that do not change the state (no-ops, and toggles that reverted) produce no edge.

### Collector output (RawPage, RawControl)

`src/browser/collect.js` runs in the page and returns a `RawPage`. It is not stored: the crawler
copies it into a State and its Controls. `RawPage` has `url`, `title`, `headings`, `dialogs`,
`selectedTabs`, `textLength`, `pageHeight` and `controls` (`RawControl[]`), and in version 2 also
`landmarks`, `stepMarkers`, `styles` and `contrastSamples`, copied to the State fields of the same
name. Since the merge of main it also has `wordCount` and `sectionCount` (always numbers), copied
the same way.

A `RawControl` has the Control facts (`key`, `role`, `name`, `nth`, `tag`, `href`, `testId`, `css`,
`box`, `visibility`, `disabled`, `inDialog`) plus what the safety rules and the action picker read:
`type` (input type), `target` and `download` (link attributes), `inForm`, `isSubmit`, `expanded`,
`selected`, `options` (`{ value, label }[]` of a select) and `ignored` (inside a
`signature.ignoreSelectors` region). In version 2 it also has `required`, `groupId`, `landmark`
and `navLandmark`, copied to the Control fields of the same name.

Since `collector-structure-facts` (1b) the collector reports `landmarks` (always an array),
`stepMarkers` (always an object) and the four control facts, and the crawler copies them as they
are. Since `quality-facts-collector`, `src/browser/collect.js` calls `src/browser/quality.js` in the
same pass (the collects in `settle` that can become a new state) to report `styles` (when
`quality.axe` is on) and the per-state facts for `quality-facts.json` (when `quality.facts` is on),
before screenshot capture; `contrastSamples` and `audits` are filled after screenshot capture on the
already-open page when `quality.axe` is on.

### Audit engine mapping

Epic 2 fills `State.audits` and cannot change the schema, so both engines were run once against the
fixture app's home page (1280×800, scrolled 300 px) to check that their output fits
`AuditEngineResult`: axe-core 4.14.1 (`axe.run()` with tags `wcag2a`, `wcag2aa`, `wcag22aa`,
`best-practice`) and IBM accessibility-checker-engine 4.0.35 (`new ace.Checker().check(document,
['IBM_Accessibility'])`), each injected into the page. Both fit. What the Accessibility measures
need (failed rules, how many elements, how severe, and where) is kept; everything else stays in the
`rawPath` file.

| Field | axe-core | IBM accessibility-checker-engine |
|---|---|---|
| `engine` | `'axe'` | `'ibm'` |
| `version` | `testEngine.version` in the results. | Not in the report. Use the installed package's version. |
| `sec` | Wall-clock time around `axe.run()`, measured by the caller. | Wall-clock time around `check()`, measured by the caller. The report's own `totalTime` (ms) stays in the raw file. |
| `violations` | One entry per item of `violations[]`. | The `results[]` whose `value` is `["VIOLATION", "FAIL"]`, grouped by `ruleId`: one entry per rule. |
| `rule` | `id`, e.g. `target-size`. | `ruleId`, e.g. `html_lang_exists`. |
| `impact` | The rule's `impact` (`minor`, `moderate`, `serious` or `critical`): the highest among its nodes. | `null`. IBM has no severity scale. |
| `count` | `nodes.length`. | Number of FAIL results for the rule (IBM reports one result per element). |
| `boxes` | Not in axe's output. Resolve each `nodes[].target` selector in the page, straight after the run: `getBoundingClientRect()` plus the scroll offset. A node whose target is an iframe or shadow-DOM path, or is gone, has no box, so `boxes` can be shorter than `count`. | Each result's `bounds` `{ left, top, width, height }`. They are already page coordinates (checked on the scrolled page; within 1 px of `getBoundingClientRect()` plus scroll). Zero-size bounds are dropped. |
| `rawPath` | Always `null` (`quality-facts-collector` keeps no raw axe file and creates no `audits/` folder). | `null` (IBM is not run). |
| `error` | One fixed string (`timed out`, `page closed`, `axe failed`, `invalid axe output`), never the thrown message. Then `violations` is `[]`, `rawPath` is `null` and `contrast` is `null`. | The same. |

**What stays only in the raw file:**

- **axe:** the `incomplete` bucket (rules that need a human check; same shape as `violations`, and
  empty on the fixture page), `passes` and `inapplicable`, and per node the `html`, `target`,
  `failureSummary`, per-node impact and the `any`/`all`/`none` check data (e.g. the measured size
  behind a `target-size` failure). Also the rule `tags` (the WCAG success criterion) and `helpUrl`.
- **IBM:** every result that is not a hard failure, namely `VIOLATION`/`POTENTIAL`,
  `VIOLATION`/`MANUAL`, `RECOMMENDATION`/… and `INFORMATION`/… (IBM's "needs review" and advisory
  levels) and all `PASS` results. Per result also the `reasonId`, `message`, `messageArgs`,
  `path.dom` (XPath), `path.aria`, `snippet` and `category`, plus the report's `nls` message table.

In `quality-facts-collector`, the crawler runs the bundled `axe-core` (the `axe-core` dependency's
`axe.min.js`, read from Node and never fetched by the page) on the already-open page right after
screenshot capture, using WCAG 2.0/2.1/2.2 A/AA tags (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`,
`wcag22aa`). It runs in an isolated world (`Page.createIsolatedWorld`, world name `ariadne-axe`, no
universal access) over a CDP session of its own that is detached afterwards: the world shares the
page's DOM and layout but none of its JavaScript, so a `window.axe` the page defines is neither used
nor touched, and axe is torn down and removed from the world after the run. `axe.run` gets
`preload: false` (axe never fetches the page's stylesheets, cross-origin ones included) and
`iframes: false` (no frame is messaged or waited on), so the step makes zero network requests. The
reduced output is validated in Node: a rule id must match `^[a-z0-9-]{1,64}$` (else the entry is
dropped), an impact outside `minor`/`moderate`/`serious`/`critical` becomes `null`, colours must look
like colours, and `version` is always the bundled axe-core's (`4.14.1`). The run is bounded by
min(10 s, the page-step bound); a run past it, or a failed one, is recorded on the kept state with a
fixed `error`. `engines.ibm` stays `null`, `rawPath` stays `null`, and no `audits/` directory is
created. Axe `color-contrast` violations populate `State.contrastSamples` and
`State.audits.contrast`; `color-contrast` `incomplete` nodes are recorded in
`State.contrastSamples` with `bg: ""` (never in `audits.contrast.failing`) so live checkers can
inspect their boxes without adding a schema v2 field.

In the original schema probe on the fixture home page axe reported 4 failed rules over 12 elements (`html-has-lang` serious,
`landmark-one-main` moderate, `region` moderate ×4, `target-size` serious ×6) and nothing
incomplete. IBM returned 202 results: 2 hard failures (`html_lang_exists`,
`aria_content_in_landmark`), 2 potential violations, 1 manual check, 3 potential recommendations
and 194 passes. The two engines agree on the missing `lang` and on content outside a landmark, and
their boxes for the same element match to within 1 px.

## Signature

`id = sha256(JSON.stringify({ route, dialogs, tabs, controls })).slice(0, 16)`, where:

- **route** is the URL normalized as follows:
  - path segments that look like ids (numbers, UUIDs, long hex, opaque mixed ids such as Convex
    or Clerk ids, `prefix_xxx` ids) become `:id`;
  - query params that match `signature.ignoreQueryParams` (utm_*, fbclid, gclid, _rsc,
    redirect_url, __clerk*) are dropped;
  - id-like query values become `:id`;
  - the query is sorted;
  - a `#/…` hash route is kept, and plain `#anchor` is dropped.
- **dialogs** and **tabs** are sorted, deduped, normalized names.
- **controls** is the sorted SET of `role:normalizedName` over non-hidden controls outside
  `signature.ignoreSelectors`. Normalized names are lower-case, have digit runs replaced by `#`,
  have whitespace collapsed, and are cut to 80 chars. Using a set means "10 Like buttons" and
  "12 Like buttons" are the same state, while an open menu (new controls) is a new state.

**Near-duplicates.** A new signature on the same route, with the same dialogs and tabs, whose
control set has Jaccard similarity ≥ `signature.similarityThreshold` (default 0.85) with a known
state is merged into that state (`stats.nearDuplicateMerges`), but only if **both** sides have
controls the other lacks (rotating content). A strict superset or subset is always a different
state.

The version 2 fields do not enter the signature: a state keeps its id from version 1.

## SQLite

The tables mirror the JSON. Every row carries `snapshot_id`, so several snapshots can be loaded
into one database for diffing. Each run writes a fresh file. JSON-valued columns end in `_json`.

```sql
snapshots(id PK, schema_version, target, start_url, app_version, role, viewport_name,
          viewport_width, viewport_height, viewport_class, crawl_set, mode, theme, config_hash,
          measure_config_hash, exemplar, started_at, finished_at, status, stop_reason,
          ariadne_version, budget_json, stats_json, robots_json, app_version_changes_json,
          used_storage_state)
states(snapshot_id, id, url, route, title, headings_json, dialogs_json, selected_tabs_json, depth,
       entry_url, parent, via_json, text_length, page_height, control_count,
       visible_control_count, discovered_at, explored, actions_capped, depth_capped,
       screenshot_json, landmarks_json, step_markers_json, styles_json, contrast_samples_json,
       audits_json, word_count, section_count,  PK(snapshot_id, id))
controls(snapshot_id, state_id, key, role, name, tag, selector_nth, test_id, css, x, y, width,
         height, visibility, disabled, in_dialog, href, risk, risk_reason, required, group_id,
         landmark, nav_landmark,  PK(snapshot_id, state_id, key))
edges(snapshot_id, seq, from_state, to_state, action_type, control_key, action_value, label,
      activated, risk, target_url, note,  PK(snapshot_id, seq))
-- indexes: states(snapshot_id, route), edges(snapshot_id, from_state), edges(snapshot_id, to_state),
--          controls(snapshot_id, risk)
```

`visible_control_count` counts non-hidden controls (visible plus folded). Booleans are 0 or 1.
The exact DDL is `SQL_SCHEMA` in `src/store.ts`.

**Version 2 columns:**

| Table | Column | Type | Holds |
|---|---|---|---|
| `snapshots` | `viewport_class` | TEXT NOT NULL | `viewport.class` |
| `snapshots` | `crawl_set` | TEXT | `crawlSet` |
| `snapshots` | `mode` | TEXT NOT NULL | `mode` |
| `snapshots` | `theme` | TEXT NOT NULL | `theme` |
| `snapshots` | `config_hash` | TEXT NOT NULL | `configHash` |
| `snapshots` | `measure_config_hash` | TEXT | `measureConfigHash` |
| `snapshots` | `exemplar` | TEXT | `exemplar` |
| `snapshots` | `robots_json` | TEXT | `robots` as JSON |
| `snapshots` | `stats_json` | TEXT NOT NULL | `stats`, now with `screenshotSec`, `auditSec`, `styleSec` and `checkpointSec` (and, after a page timeout, `pageTimeouts` and `pageTimeoutLog`, after a page reloaded under the crawler, `pageReloads` and `pageReloadLog`, and once a state was given up, `givenUpStates`, t-042) |
| `snapshots` | `app_version_changes_json` | TEXT | `appVersionChanges` as JSON; NULL when absent (t-044) |
| `snapshots` | `used_storage_state` | INTEGER | `usedStorageState`: 1 for true, 0 for false; NULL when absent |
| `states` | `depth_capped` | INTEGER NOT NULL | `depthCapped`: 1 for true, 0 for false |
| `states` | `screenshot_json` | TEXT | `screenshot` as JSON |
| `states` | `landmarks_json` | TEXT | `landmarks` as JSON |
| `states` | `step_markers_json` | TEXT | `stepMarkers` as JSON |
| `states` | `styles_json` | TEXT | `styles` as JSON |
| `states` | `contrast_samples_json` | TEXT | `contrastSamples` as JSON |
| `states` | `audits_json` | TEXT | `audits` as JSON |
| `states` | `word_count` | INTEGER | `wordCount`; NULL when absent (merge of main, PANT-1388) |
| `states` | `section_count` | INTEGER | `sectionCount`; NULL when absent (merge of main, PANT-1388) |
| `controls` | `required` | INTEGER | `required`: 1, 0 or NULL |
| `controls` | `group_id` | TEXT | `groupId` |
| `controls` | `landmark` | INTEGER | `landmark` |
| `controls` | `nav_landmark` | INTEGER | `navLandmark` |

A JSON `null` is stored as SQL `NULL`, in the `_json` columns too. Nested shapes are JSON text;
scalar control facts get real columns so that controls can be queried directly. `edges.risk` holds
the two new RiskKinds, `robots` and `excluded`, like any other.

Example: the heaviest screens.

```sql
SELECT route, title, control_count FROM states WHERE snapshot_id = ? ORDER BY control_count DESC LIMIT 20;
```

Example: states the depth cap cut off.

```sql
SELECT route, title, depth FROM states WHERE snapshot_id = ? AND depth_capped = 1;
```

### Measures tables

`ariadne digest` (PANT-1388, D13) adds (drops and recreates) three tables in the run's
`graph.sqlite`. They are not part of `SQL_SCHEMA`: the DDL is `MEASURES_SQL` in
`src/digest-out.ts`, and definitions are in [measures.md](measures.md). The crawler writes a fresh
`graph.sqlite` at every checkpoint, so a resumed crawl drops them; run `ariadne digest` again.
`contrast_failures` is filled from the contrast report the digest joins (`contrast.json` in the run
directory, or `--contrast <file>`), and is empty when there is none.

```sql
screen_measures(snapshot_id, state_id, route, score, heavy, heavy_reasons_json, controls,
                controls_above_fold, controls_hidden, words, words_estimated, sections, fields,
                required_fields, optional_fields, depth, modals, links_out, contrast_json,
                contrast_failures, dead_end, terms_json, ui_laws_json, ui_law_flags_json,
                PK(snapshot_id, state_id))
flow_measures(snapshot_id, name, found, reason, steps, clicks, typing_fields, screens, branches,
              dead_ends, long, long_reasons_json, path_json, result_status, result_ms,
              time_to_result_ms, result_json, progress_json, progress_flagged,  PK(snapshot_id, name))
              -- result_status: 'route-only' or the result goal's status (docs/measures.md "Result goals")
contrast_failures(snapshot_id, state_id, theme, target, html, x, y, width, height, fg, bg, ratio,
                  required, apca)
```

Example: heavy screens and what makes them heavy.

```sql
SELECT route, score, heavy_reasons_json, terms_json FROM screen_measures
 WHERE heavy = 1 ORDER BY score DESC;
```

## Sibling artifacts

Files derived from a finished `graph.json` and written next to it in `runs/<snapshot-id>/`
(`suggestions.json`, `quality-facts.json` and `motion-edges.json` are kept current during the crawl too). Each has its own format version; readers
reject other versions. None changes graph.json or SQL_SCHEMA (`ariadne digest` adds its own tables
to `graph.sqlite`, see [Measures tables](#measures-tables)).

| File | Written by | Format |
|---|---|---|
| `scores.json`, `scores.sqlite` | `ariadne measure` | [measure.md](measure.md#scoresjson-member-file) (C2). `states[id].coverage` is filled from `explored`/`actionsCapped`/`depthCapped` and `app.completenessByFeature` from `features.json` ([Coverage](measure.md#coverage)) |
| `features.json` | the end of every crawl session (any mode; `Feature.flows` from its walkthroughs), and `ariadne features` | below (C7) |
| `walkthroughs.json` | the end of every `--mode flows` or `--mode full --flows-first` crawl session | below (C7) |
| `suggestions.json` | the crawler only (the flow suggester), while the crawl runs and at the end of every session; never the CLI or the UI | below (C6) |
| `quality-facts.json` (`schema` 1, Q2) | the crawler only, atomically at each checkpoint and at the end of every session; preserved across `--resume` | below (Q2) |
| `measures.json` (`measuresVersion` 1) | `ariadne digest` (PANT-1388, D13; `ariadne measure` on main before the merge) | `MeasuresReport` in `src/digest.ts`: per-screen measures and score terms, per-flow measures, dead ends. [measures.md](measures.md). It also adds the [Measures tables](#measures-tables) to `graph.sqlite` |
| `motion.json` (`schema` 1, Q5; beta, D22) | `ariadne motion` only (the motion pass, off by default: `motion.enabled`), atomically; it resumes from the file | below (Q5) |
| `motion-edges.json` (`schema` 1, Q6; beta, D22) | the crawler only, when `motion.observeCrawl` is on, atomically at checkpoints and at the end of every session; preserved across `--resume` | below (Q6) |
| `tools-judge.json` (`schema` 1, J1, mode 0600) | `ariadne judge` (D23), atomically | [judge.md](judge.md#the-file-contract-j1): the dostal-tools compliance result (legal and accessibility items), the motion options (missing high-craft transitions per state, ranked; suggestions, not failures) and, optionally, the cta part (main actions with a generic label, each with a hint; suggestions) |
| `motion-offer.json` (`schema` 1, Q8, mode 0600; beta, D24) | `ariadne motion offer` only, atomically | [motion-offer.md](motion-offer.md#q8-motion-offerjson): every catalogue kind with its status and the stored fields it came from, scrubbed sample controls, the ranked public options per offered kind and the private entries listed apart |
| `motion-picks.json` (`schema` 1, Q7, mode 0600; beta, D24) | the offer page (story motion-offer-page; the types, reader and writer are in `src/motion/picks.ts`) | [motion-offer.md](motion-offer.md#q7-motion-picksjson): at most one pick per kind, with its budget label, and ratings 1 to 5 |
| `contrast.json` (`contrastVersion` 2, mode 0600) | `ariadne contrast` (D13): a read-only revisit of each state's entry URL inside the crawl safety layers | `ContrastReport` in `src/contrast.ts`: `skipped` (states per skip reason), `blockedRequests`, and `states[stateId][theme]` = status (`ok`, `skipped` with its `skip` reason, `unreachable`, `theme-not-applied`, `error`), failure count and failing elements with box, colours, WCAG ratio and APCA Lc. [measures.md](measures.md#contrast-pass) |

The guide (`ariadne guide`, [guide.md](guide.md), D15) reads `graph.json` only. Its drift reports go
to one JSON-lines file for all snapshots (`guide.server.driftLog`, default `runs/guide-drift.jsonl`,
relative to the working directory). Each line is
`{ at, kind, via, goal, snapshotId, stateId, controlKey, role, name, step, url }`. The chart
(`ariadne chart`, [chart.md](chart.md), D14) reads `graph.json`, `measures.json` when present and the
images in `screens/`, and writes a static site to the directory it is given.

One derived file sits in the set directory instead, next to `set.json`:

| File | Written by | Format |
|---|---|---|
| `runs/sets/<setId>/scores-set.json` (`scoresVersion` 1) | `ariadne measure <set-dir\|set-id>` | [measure.md](measure.md#scores-setjson-c2-setscoresfile-scoresversion-1) (C2 `SetScoresFile`): member hashes, the same-route index, feature completeness (`featureCompleteness[F][snapshotId]`, filled from each member's `app.completenessByFeature`) |

### features.json (`featuresVersion` 1, C7)

```ts
type FeatureId = string;                   // featureIdFor(routePrefix, navLabel): `${routePrefix}|${normalizeName(navLabel) ?? ''}`
interface Feature {
  id: FeatureId; name: string; routePrefix: string; navLabel: string | null;
  states: string[];                        // state ids, graph order
  flows: FlowId[];                         // walkthroughs whose featureId is this id
  coverage: CoverageCounts & { ratio: number };   // complete / states.length, 0 when empty
}
interface FeaturesFile { featuresVersion: 1; snapshotId: string; graphHash: string;
  derivedAt: string; features: Feature[]; unassigned: string[] }
```

`graphHash` is the sha256 hex of the graph.json bytes the file was derived from, `derivedAt` an ISO
8601 time. Every state id is in exactly one `Feature.states` or in `unassigned`. Written atomically,
mode 0600. Rules (nav entries, route prefixes relative to the start URL, assignment, coverage):
[measure.md](measure.md#features). Types: `src/measure/features.ts`. Read with `loadFeatures(id)`
(src/read), which returns null while the file is absent.

The crawler writes it at the end of every session (after `graph.json`), from `graph.json`, with
`Feature.flows` taken from that crawl's walkthroughs (none outside the flows modes). A failure to
write it is logged and does not fail the crawl; `ariadne features <run-dir>` derives it again.

### walkthroughs.json (`walkthroughsVersion` 1, C7)

```ts
interface Walkthrough {
  flowId: FlowId; status: 'reached' | 'not-found' | 'pending';
  reachedState: string | null;             // the first new state matching `to` (via stops passed)
  path: ActionRef[];                       // State.via of each state from the start down to reachedState
  statesExplored: number;                  // explores begun when it was reached, or at the end
  fallbackUsed: boolean;                   // the plateau fallback ran for this flow
  featureId: FeatureId | null;             // features.json feature holding reachedState (or the fallback feature)
}
interface WalkthroughsFile { walkthroughsVersion: 1; snapshotId: string; walkthroughs: Walkthrough[] }
```

One entry per declared `FlowDecl` of the measure config, in config order; a `JoinedFlowDecl` is
never walked or listed. Written atomically, mode 0600, at the end of every session of a `--mode
flows` or `--flows-first` crawl, also when it was interrupted (unreached flows `pending`). Rules:
[flows.md](flows.md#walkthroughs). Types: `src/crawl/walkthrough.ts`. Read with
`loadWalkthroughs(id)` (src/read), which returns null when the file is absent and throws
`UnsupportedWalkthroughsError` for another version.

### suggestions.json (`suggestionsVersion` 1, C6)

```ts
type SuggestRule = 'verb' | 'form-submit' | 'wizard' | 'create-dialog' | 'betweenness-entry';
interface Suggestion {
  id: string;                              // sha256(canonical(to) + '|' + routePrefix).slice(0, 16)
  routePrefix: string;                     // route prefix of the evidence state; part of the id
  name: string; from: StateMatcher; to: StateMatcher;
  evidence: { rule: SuggestRule; stateId: string; detail: string }[];   // capped at 5
  featureId: FeatureId | null;             // display and grouping only; never part of the id
  score: number;
  firstSeenAt: string; snapshotId: string;
}
interface SuggestionsFile {                // runs/<id>/suggestions.json; single writer: the crawler
  suggestionsVersion: 1; snapshotId: string; crawlSet: string | null;
  suggestions: Suggestion[];               // never removed; no status field; rewritten atomically
}
```

Candidate flows the flow suggester proposed during the crawl, in first-seen order. The crawler is
the only writer: it rewrites the file atomically (`writeFileAtomic`, mode 0600) as soon as a new id
or new evidence appears, and once more at the end of every session (so a crawl with the suggester on
always leaves one, possibly with no suggestion). On `--resume` it loads the file first, so every
earlier suggestion keeps its id, `firstSeenAt` and evidence; entries are never removed. A file it
cannot read is kept as it is and the suggester is off for that session. With `suggest.enabled`
false nothing is written. A suggestion has no status: accepted, rejected and priority live only in
the target overlay (`suggestionStatus`, below), keyed by the suggestion id. `from` and `to` are
string patterns only (never `{ re }`), valid FlowDecl ends under the overlay's rules. Rules, ids and
score: [flows.md](flows.md#suggester). Types and the validating parser (`parseSuggestionsFile`):
`src/measure/suggest.ts`.

### quality-facts.json (`schema` 1, Q2)

```ts
interface QualityFactsFile {               // runs/<id>/quality-facts.json; single writer: the crawler
  schema: 1;
  kind: 'ariadne-quality-facts';
  run: string;                             // snapshotId
  crawler: string;                         // ariadneVersion
  states: Record<string, StateQualityFacts>;
}
interface StateQualityFacts {
  scroll: { x: number; y: number };        // window scroll position at measurement (never mutated)
  doc: { scrollWidth: number; clientWidth: number; scrollHeight: number };
  controls: Record<string, ControlQualityFacts>; // keyed by sanitizeQualityControlKey(Control.key), every stored control
  clipped: ClippedTextFact[];              // failing clipped-text elements only (check 10 logic)
  firstH1: Box | null;                     // first visible h1 box (chrome fallback without main)
  ms: { facts: number; axe: number | null }; // in-page ms; axe null when axe is off or was skipped
  tells?: StateTellFacts;                  // PANT-4994, optional: generated-page tells (docs/quality.md)
}
interface StateTellFacts {
  eyebrow: TellFact; gradientText: TellFact; sideTab: TellFact; transitionAll: TellFact;
  easeIn: TellFact; monoLabel: TellFact; nestedCard: TellFact;
  easeVars: { undefinedNames: string[]; sheetsUnread: number }; // at most 20 names matching ^--ease[A-Za-z0-9_-]{0,40}$
}
interface TellFact {
  count: number;                           // every matching rendered element
  boxes: Box[];                            // the first 20 of them
}
interface ControlQualityFacts {
  visible: Box | null;                     // rect clipped by viewport and every clipping ancestor
  onTop: boolean | null;                   // hit-test at visible centre (true if element/descendant/label)
  display: 'inline' | 'block' | 'other';
  inTextBlock: boolean;                    // inline link/control inside a paragraph with sibling text
  label: { box: Box } | null;              // clickable <label> box for native inputs/checkboxes/radios
  position: 'static' | 'fixed' | 'sticky' | 'other';
  fontSizePx: number;
  tabindex: number | null;
}
interface ClippedTextFact {
  box: Box;
  axis: 'x' | 'y' | 'both';
  truncation: 'ellipsis' | 'line-clamp' | 'none';
  hasTitle: boolean;
  inScroller: boolean;                     // inside an overflow-x/y scroll/auto container (e.g. carousel)
}
```

Per-state geometry and quality facts collected in the crawler's already-open page by
`src/browser/quality.js` (read-only DOM/CSSOM calls only: no navigation, click, focus, scroll, key
press, or network request). The crawler is the single writer: it writes `quality-facts.json`
atomically (`writeFileAtomic`, mode 0600) at each checkpoint and at the end of every session. On
`--resume`, existing state entries are loaded and preserved; if the file cannot be read or fails
validation, it is left untouched and writing is disabled for that session. When `quality.facts` is
`false`, nothing is written.

**Version rule:** A reader MUST refuse an unknown `schema` (anything other than `1`) or an unknown
`kind` (anything other than `'ariadne-quality-facts'`). Any field added in a future revision is
optional with a default, so older readers ignore unknown extra fields safely. Types and validating
parser (`parseQualityFactsFile`): `src/crawl/quality-facts.ts`.

The facts come from the same collect.js pass as the state's `controls` (the collect inside `settle`
that the state was recorded from), so every stored control has an entry and the keys cannot drift
from `State.controls`. `ms.facts` is that pass's in-page time; `ms.axe` the axe step's (`null` when
`quality.axe` is off or axe was skipped because the page was replaced during capture).

**Privacy and security:** `quality-facts.json` holds boxes, booleans, enums and numbers, plus two
kinds of string: the `controls` keys, and the `tells.easeVars.undefinedNames` CSS custom property
names (the site's own stylesheet identifiers, validated against `^--ease[A-Za-z0-9_-]{0,40}$`; no
page text). Those, and `ContrastSample.controlKey`, are `Control.key`
(role, accessible name, index) with every e-mail address (including `%40`-encoded), URL query
string, and attached URL fragment (`/path#...`) pseudonymised deterministically as `<redacted:` +
the first 8 hex digits of its unsalted SHA-256 + `>` (`sanitizeQualityControlKey`). A reader
finds a control's facts with `facts.controls[sanitizeQualityControlKey(c.key)] ?? facts.controls[c.key]`;
a key with none of those (`button|Save|0`, `button|Community #1|0`) is written unchanged. No page
body text, input value, cookie, `localStorage`/`sessionStorage` value, URL query string or URL
fragment is recorded in `quality-facts.json`,
`State.styles`, `State.contrastSamples` or `State.audits` (`styles` holds computed CSS values;
`audits` holds validated rule ids, impacts, counts and boxes; axe `error` is a fixed string). The
in-page probe's diagnostic `sig()` text (which does read labels) is never persisted.

#### What is not recorded (and why)

- **Keyboard Tab walk:** Pressing Tab moves focus and fires focus/blur handlers that can mutate page
  state or issue network requests; it stays sandbox-only outside the crawler.
- **Motion / animations and layout shift (CLS):** Cut from this plan; measuring motion or CLS
  requires multi-frame observation across interactions rather than a single read-only DOM snapshot.
  The motion grading beta (D22) measures motion in its own files, `motion.json` and
  `motion-edges.json` (below), never here.
- **Page weight / network transfer sizes:** Cut from this plan; requires network response-size
  instrumentation outside the DOM collect step.
- **ARIA snapshots:** Not recorded; they embed page text content (privacy risk on signed-in crawls)
  and duplicate control metadata at high byte cost.
- **Raw axe output (`audits/<stateId>.axe.json`) and IBM engine:** Raw axe results embed DOM HTML
  snippets and text content that could leak signed-in data, so `rawPath` is always `null` and no
  `audits/` folder is created. IBM accessibility-checker-engine is not run (`engines.ibm: null`).

### motion.json (`schema` 1, Q5) and motion-edges.json (`schema` 1, Q6): motion grading, beta

Motion grading is a beta ([D22](decisions.md#d22-motion-grading-beta-2026-12-22-epic-motion-grading)):
off by default (the `motion` config section, left out of `configHash`), outside the complexity
score, and outside `ariadne check`'s findings, triage and gates. Neither file changes graph.json,
`SQL_SCHEMA`, `SCHEMA_VERSION` or `CrawlStats`; pass and observation stats live in the files. Types,
strict readers (`parseMotionFile`, `parseMotionEdgesFile`, `readMotionFile`, `readMotionEdgesFile`)
and writers (`writeMotionFile`, `writeMotionEdgesFile`): `src/motion/contract.ts`.

```ts
type MotionProbeType = 'load' | 'hover' | 'focus';
type MotionCheckId = 'motion-reduced-motion' | 'motion-autoplay' | 'motion-slow' | 'motion-far' | 'motion-wild'
  | 'motion-snap' | 'motion-layout' | 'motion-no-feedback' | 'motion-flight' | 'motion-transition-all';

interface DeclaredAnimation {              // getTiming()/getKeyframes(): declared, never wall-clock
  type: 'css-transition' | 'css-animation' | 'web-animation';
  name: string | null;                     // animation name, transition property or WAAPI id
  properties: string[]; duration_ms: number; delay_ms: number;
  iterations: number | null;               // null = infinite
  easing: string;
  finished: boolean;                       // finished when read (load lists those by declared timing, never rewound)
  extents: { translate_px: number | null; scale: [number, number] | null;
             opacity: [number, number] | null; rotate_deg: number | null };   // null = not animated
  element: { role: string | null; box: Box | null; busy: boolean; pause_control: boolean } | null;
}

interface MotionFile {                     // runs/<id>/motion.json; single writer: ariadne motion
  schema: 1;
  kind: 'ariadne-quality-motion';
  run: string;                             // snapshotId
  crawler: string;                         // ariadneVersion
  rules_version: string | null;            // MOTION_RULES_VERSION (semver); null before any check ran
  stats: {                                 // pass stats: never in CrawlStats
    started_at: string; updated_at: string; complete: boolean; sessions: number;
    states_total: number; states_measured: number; probes: number; frames: number;
    settle_ms: number; settle_capped: number; blocked_requests: number;
    limits: { max_states: number; max_probes_per_state: number; settle_cap_ms: number };
  };
  probes: MotionProbe[];
  findings: MotionFinding[];
  not_reachable: { state: string; reason: string }[];                 // no entry URL, over maxStates
  not_measurable: { state: string; probe: string; reason: string }[]; // rAF, canvas, no :focus-visible
}
interface MotionProbe {
  id: string;                              // 'load', or 'hover-'/'focus-' + 12 hex of the control key
  state: string;
  type: MotionProbeType;
  control: string | null;                  // sanitised Control.key; null for load
  frequency_class: 'once' | 'frequent' | 'occasional';   // load is always once
  enter: MotionPhase;
  exit: MotionPhase | null;                // null for load
  reduce: MotionPhase | null;              // enter under prefers-reduced-motion: reduce
  frames: { phase: 'enter' | 'exit'; at_ms: number; path: string }[];   // motion/<state>/<probe id>/<name>.png|webp
  computed_transitions: ComputedTransition[] | null;   // hover/focus control at rest; null for load or not read
}
interface ComputedTransition {             // getComputedStyle transition-property paired with transition-duration
  property: string;                        // a longhand, or 'all'; the duration list repeats as CSS repeats it
  duration_ms: number;                     // 'all' with 0 is the CSS initial value, not a declared transition
}
interface MotionPhase { declared: DeclaredAnimation[]; measures: MotionMeasures }
interface MotionMeasures {                 // px, ms; scale and opacity relative to rest
  total_ms: number; properties: string[]; easings: string[]; iterations: number; infinite: boolean;
  travel_px: number; snap_px: number; overshoot_px: number;
  scale_range: [number, number]; opacity_range: [number, number];
  rotate_deg: number; skew_deg: number; transform_3d: boolean;
  pointer_tracking: boolean | null;        // hover only
  animates_layout: boolean; neighbour_shift_px: number;
  feedback: boolean | null;                // hover and focus only
}
interface MotionFinding {
  id: string;                              // 'm-' + 12 hex
  check: MotionCheckId;
  class: 'decisive' | 'advisory' | 'preference';   // no judge class; preference: a named owner pick (D22)
  severity: 'major' | 'minor' | 'info';
  state: string;
  probe: string | null;                    // the probe; null only for motion-flight
  edge: string | null;                     // the Q6 record id; motion-flight only
  evidence: string;                        // at most 300 characters
}

interface MotionEdgesFile {                // runs/<id>/motion-edges.json; single writer: the crawler
  schema: 1;
  kind: 'ariadne-quality-motion-edges';
  run: string; crawler: string;
  signed_in: boolean;                      // observation works signed in; it records no images
  stats: { started_at: string; updated_at: string; sessions: number;
           presses_observed: number; animations: number; observe_ms: number };
  edges: {
    id: string;                            // 'e-' + 12 hex of from, action, control, to
    from: string; to: string | null;
    action: 'click' | 'select' | 'type' | 'navigate';
    control: string | null;                // sanitised Control.key; null for navigate only
    started: DeclaredAnimation[];          // what the press started: declared timing, no frames
  }[];
}
```

**`motion-transition-all` (PANT-3585):** a decisive probe check that flags a hover or focus control
whose `computed_transitions` holds `all` with a duration over 0. Its evidence is the control key and
the computed transition, read by the same probe that records declared timing, so it needs no press of
its own. A control with no transition computes `all 0s` (the CSS initial value) and is not flagged.
`getAnimations()` cannot show it: each running transition names one expanded longhand. Source: the
[Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) (MIT),
Animations: "Never `transition: all`." (THIRD_PARTY_NOTICES.md). Like every motion check it is beta:
in `motion.json` only, never in the score, `findings.json`, triage or gates. Lab pages:
`/v2/motion/transition-all` (flagged) and `/v2/motion/transition-explicit` (its good twin).

**Version rule:** a reader refuses an unknown `schema` (anything other than `1`) or `kind` with
`UnsupportedMotionError` (Q5) or `UnsupportedMotionEdgesError` (Q6), naming the file. A field added
later is optional with a default, so a reader ignores fields it does not know. The writers check the
file with their own reader first and write nothing it would refuse, then write atomically
(`writePrivateAtomic`, mode 0600). An absent file reads as "motion not measured" (`null`), never as an
error.

**Checked by the readers:** state ids are signatures; a probe id fits its type (`load` has no control,
no exit, no computed transitions and is always `once`); probe ids are unique per state; a frame path is
`motion/<state>/<probe id>/<name>.png|webp`, so it can never point outside its probe's folder; every
finding but `motion-flight` names a probe, and `motion-flight` names a Q6 record; ranges are
`[min, max]`; every number is finite.

**Privacy:** the only free strings are CSS names (computed transition properties at most 64
characters) and easings, roles, sanitised control keys
(`sanitizeQualityControlKey`, as in Q2), reasons and evidence. Each is bounded, carries no control or
format character, and is refused when it holds an e-mail address, query text, a cookie name or a
credential. No page text, input value, URL query or image is in either file. Frames are image files
under `motion/`, taken with the state screenshot's masks (story motion-frames).

## Checkpoint v2 (`checkpoint.json`, C8)

Written atomically after the root state, after every explored state and when the crawl stops. Types:
`src/crawl/frontier.ts`. `checkpointVersion` is always the **first key**: a reader may sniff the
first 64 bytes against `/^\s*\{\s*"checkpointVersion"\s*:\s*2\s*[,}]/` before parsing the whole file.
`totals` is always the **last key** (since crawl-mode-flows), so a reader can take it from the
file's tail (`"totals":{...}}`) without parsing the graph.

```ts
interface FrontierEntry {
  stateId: string; priority: number;       // higher first
  seq: number;                             // discovery counter; ties broken by lower seq
  depth: number;
  parts: { user: number; goal: number; novelty: number; depthPenalty: number };
}
interface CheckpointV2 {
  checkpointVersion: 2;
  graph: Graph; sigParts: Record<string, SignatureParts>;
  frontier: { entries: FrontierEntry[]; nextSeq: number; seenRouteTemplates: string[] };
  mode: CrawlMode; phase: 'flows' | 'full' | null;
  configHash: string;
  measureConfigHash?: string | null;      // additive (crawl-mode-full); absent from older checkpoints
  overlayHash: string | null;
  chunk: { index: number; completed: number; startedAt: string;
           usage: { timeSec: number; newStates: number } };
  walkthroughs: Walkthrough[] | null;
  flowProgress?: FlowProgress[];           // additive (crawl-mode-flows); only crawls that walk flows
  timeoutAttempts?: Record<string, number>; // additive (t-042, t-056); only while an attempt is pending
  appVersion?: string;                     // additive (t-044); only when the session knew one
  totals: { states: number; timeSec: number };   // always the LAST key
}
interface FlowProgress {                   // src/crawl/walkthrough.ts
  flowId: FlowId; stale: number; fallback: boolean;
  fallbackFeature: FeatureId | null; fallbackPrefix: string | null;
}
```

| Field | Meaning |
|---|---|
| `frontier.entries` | The states still to explore, in explore order: priority descending, then `seq` ascending (D10). `priority = user + goal + novelty - depthPenalty`; `parts` records each term as scored at push. An entry whose exploration was cut short stays first. |
| `frontier.nextSeq` | The next `seq`; one per state ever queued in this snapshot. |
| `frontier.seenRouteTemplates` | Every route template (normalized route, `:id` templated) queued so far, in first-seen order: the novelty bonus is earned once per template. |
| `mode` | The snapshot's mode, as `Snapshot.mode`. `--resume` in another mode is refused before the lock: `checkpoint mode bounded does not match --mode full` (exit 2). |
| `phase` | `--mode full --flows-first` only: `'flows'` while the walkthroughs lead, then `'full'` for good (D10 part 4); `null` in every other crawl, `--mode flows` included. `--resume` with `--flows-first` refuses a checkpoint whose phase is `null`, and without it one whose phase is set (exit 2). |
| `configHash` | `configHash(cfg)` of the session that wrote this checkpoint. On a resume it can differ from the snapshot's first-run `configHash`. The next resume compares its config with this value, so a changed config is warned about once. |
| `measureConfigHash` | `hashMeasureConfig()` of the measure config of the session that wrote this checkpoint, or `null` without one. Written since crawl-mode-full; the next resume compares with it, so a changed measure config is warned about once however many chunks follow. A checkpoint without the key uses the older rule (warn when `configHash` changed and the measure config differs from the snapshot's first-run one). |
| `overlayHash` | `overlayHash()` (sha256 of the canonical JSON) of the target overlay in force when this checkpoint was written, or `null` with no overlay (see [The target overlay](#the-target-overlay-overlayjson-c6)). The crawler re-reads the overlay at every checkpoint and re-scores the whole frontier when its hash differs from this value, before writing (D10 part 5); a resume does the same once against the stored value. Determinism is per (`configHash`, `overlayHash`). |
| `chunk` | One chunk is one full-mode session (one invocation or queue cycle) of this snapshot; in bounded and flows mode `index` and `completed` stay 0. `index` is the session's number: it rises by one when each session starts (1 for a new snapshot). `completed` rises by one, once, when a session finishes: it ended by the session limit, `--chunk-states`, an empty frontier or an overall cap; a stop request, a signal, a robots stop or an error leaves it unchanged, and so does a session that explored no state and found none. `completed` is the ONE chunk counter (C9): the queue, `SnapshotSummary.chunksCompleted` and the progress view read it and keep no count of their own. `startedAt` is this session's start; `usage` its crawl time (s) and new states (a new snapshot's first session counts its start state; `--chunk-states` caps this number). Checkpoints written before crawl-mode-full, and bounded ones, have `index` and `completed` 0. |
| `totals` | States in the graph and `stats.elapsedSec` so far, across sessions. Full mode's `--total-states` and `--total-time` compare with these. |
| `walkthroughs` | The walkthroughs (C7, as in walkthroughs.json) of a `--mode flows` or `--flows-first` crawl, `null` otherwise. Restored on `--resume`, by flow id: a flow declared since starts pending, one no longer declared is dropped. |
| `timeoutAttempts` | Triage t-042: per queued state, the attempts at it that ended in a page timeout ([Page timeouts](#page-timeouts-t-042)) or, since t-056, in the page reloading under the crawler ([Page reloads under the crawler](#page-reloads-under-the-crawler-t-056)). At 3 confirmed attempts the state is given up. Only confirmed attempts are written (a page loaded after the attempt's last timeout): an attempt still unconfirmed when the checkpoint is written is left out, whatever ends the session. Written only while a confirmed one is pending. |
| `appVersion` | Triage t-044: the app version the session that wrote the checkpoint recorded on, read from the pages (never an `--app-version` label). A manual resume takes it as its reference. Absent when none was known. |
| `flowProgress` | The plateau bookkeeping per flow (explores since its best goal score rose, whether it fell back and to which feature), so a resumed crawl continues the same count. Written by crawls that walk flows only; absent otherwise. |

A crawl that stops at the size ceiling ([Size limit](#size-limit)) writes a normal CheckpointV2: no
new field, `graph.snapshot.status` `budget-exhausted` and `stopReason` `size-ceiling: ...`.

### Size limit

`graph.json` and `checkpoint.json` are each built as one JSON string (`JSON.stringify` of the whole
graph) before they are written, and V8 caps a string at 2^29-24 = 536,870,888 characters
(`MAX_JSON_CHARS` in `src/store.ts`, from `buffer.constants.MAX_STRING_LENGTH`). Past it
`JSON.stringify` throws `RangeError: Invalid string length`. The same number caps the file in UTF-8
bytes: Node's `readFileSync(path, 'utf8')` refuses a larger file (`ERR_STRING_TOO_LONG`), and a
non-ASCII site (CJK text is 3 bytes per character) passes it in bytes well before it does in
characters. So every reader of these files decodes with `readFileSync(path).toString('utf8')`, which
has no byte limit, and the guard below counts both. The Epic 1 performance audit measured
where that happens at flayr desktop density
(`.pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md`):

| File | Characters per state | Throws between | At 5,000 states |
|---|---|---|---|
| `graph.json` (pretty-printed) | about 64 KB | 8,200 states (526.7 MB, written) and 8,500 | 321 MB, 59% of the limit |
| `checkpoint.json` (compact) | about 39 KB | 13,600 states (534.3 MB, written) and 13,750 | 196 MB, 37% of the limit |

At mobile density (33 KB per state in the checkpoint) the limits are about 10,000 and 16,000 states.
Before this was fixed, the default ceiling of 20,000 states let a full or queued crawl pass both:
every session end threw after about 8,400 states, and past about 13,700 the first checkpoint of every
session threw, so the crawl wedged. Two rules keep every write below the limit until the writes
stream (triage t-046):

- **The cap.** `budget.hardMaxStates` defaults to 5,000 and may not exceed 5,000
  (`MAX_HARD_MAX_STATES`); a config asking for more fails `invalid-config`, naming the limit and the
  reason. At its default it is left out of `configHash`, so a default config keeps its hash.
- **The guard.** A denser site can reach the limit before 5,000 states, and bounded mode's
  `maxStates` has no upper bound, so every mode also stops at a **size ceiling**. After each
  checkpoint the crawler keeps its size, the larger of its characters and its UTF-8 bytes (the JSON
  is encoded once, and those bytes are what is written); once that reaches 80%
  (`SIZE_CEILING_FRACTION`) of the limit, exploring stops at the next safe point, `budget-exhausted`
  with stopReason `size-ceiling: checkpoint.json reached N% of the string limit (L characters or
  UTF-8 bytes) at S states`. The final checkpoint and `graph.json` are then still written: one step grows the graph by
  a few states, far less than the 20% left. `graph.json` is pretty-printed while that fits and
  compact JSON otherwise (about 0.6 times the size, and smaller than the checkpoint, which holds the
  same graph plus the frontier and signatures); readers parse either. JSON that would pass the limit
  anyway, in characters or bytes, is never written and never thrown out of the crawl: the previous
  `checkpoint.json` (or `graph.json`) stays as it was, the refusal is logged, and the crawl stops the
  same way (`size-ceiling: checkpoint.json would pass ...`). A `--resume` seeds the guard with the
  byte size of the checkpoint it loads, so a member that stopped at 80% stops at once, like one at an
  overall cap. A member whose last write was refused resumes from the checkpoint before it: the
  resume redoes that one step, is refused the same write and stops again (`budget-exhausted` each
  time, never a loop). The run queue counts a `budget-exhausted` member as finished and never runs it
  again.

**v1 is not resumable.** A checkpoint without `checkpointVersion` (the v1 shape `{ graph, queue,
sigParts }`) carries no frontier, `seq` or seen set, so it cannot continue the same order. `ariadne
crawl --resume <dir>` refuses it with `checkpoint v1 is not resumable; re-crawl` and a non-zero
exit, before the lock, a set or any write. Another version number is refused the same way. The read
library (`src/read`) only reads `graph` from a checkpoint, so a v1 one still lists as a running
snapshot.


## The target overlay (`overlay.json`, C6)

`ARIADNE_HOME/targets/<target>/overlay.json` (under `/pantheon` on dragon, never in the repo): the
uncommitted, runtime-editable layer on top of the tracked config (design discussion §3b #8, D10
part 5). Only the CLI writes it (`ariadne priorities list|set|rm`; `ariadne flows accept|reject|rename`), inside
`overlay.lock` in the same directory and atomically (0600; directories 0700). Types and validation:
`src/crawl/overlay-format.ts` (the read side, which src/read imports) and `src/crawl/overlay.ts` (the
writers and `overlay.lock`). Read with `loadOverlay(target)` (src/read): null when absent,
`UnsupportedOverlayError` for another `overlayVersion`.

```ts
interface Overlay {
  overlayVersion: 1; target: string; updatedAt: string;
  priorities: { id: string; match: { route: TextPattern } | { feature: FeatureId }; weight: number;
                source: 'cli' | 'ui'; at: string }[];
  acceptedFlows: (FlowDecl & { fromSuggestion: string | null; priority: number | null; acceptedAt: string })[];
  suggestionStatus: Record<string, { status: 'accepted' | 'rejected'; priority: number | null; at: string }>;
}
```

| Field | Meaning |
|---|---|
| `overlayVersion` | Always 1. Any other value is refused. |
| `target` | The target slug; it must equal the directory name. |
| `updatedAt` | When the CLI last wrote the file (ISO 8601). Part of the hash. |
| `priorities` | Live frontier rules, after the config's (file, then `--priority`). `id` = `'p-' + sha256(canonicalJson(match)).slice(0, 8)`, unique; `set` upserts by it. `match.route` is a plain pattern: 1-200 characters, no control or invisible format (Cf) character, at most 8 `*`, never `{ re }`. `match.feature` is 1-300 characters. `weight` is finite, \|w\| <= 1000. `source` says who set it (`--source=cli|ui`). |
| `acceptedFlows` | Flows accepted with `ariadne flows accept` (the UI goes through the same command). Each is a C4 `FlowDecl` (the suggestion's `name`, `from` and `to`) with `fromSuggestion` (the suggestion id; null for a flow that did not come from one), `priority` (the accept's `--priority`, an integer from -100 to 100, or null) and `acceptedAt`. Its id is `sugg-<first 8 hex of the suggestion id>` until `ariadne flows rename` gives it a slug (allowed while no rating references it); accepting again updates the entry with that `fromSuggestion` in place. The crawler walks them after the measure config's flows, and measure adds them to its measure config's `flows` (FlowDecl fields only); a file flow wins on an id clash in both. Matchers follow the tracked-config rules without `{ re }`. |
| `suggestionStatus` | Per suggestion id (16 hex): `{ status: 'accepted' \| 'rejected', priority, at }`, the latest decision. A reject also removes the flow whose `fromSuggestion` is that id. A suggestion with no entry is 'new' (`loadSuggestions`). |

Every read validates the whole file: unknown keys are refused (no safety key, start URL or
allowed origin can be set here), the file is at most 1 MiB, and each list holds at most 1000
entries. `overlayHash` = sha256 of `canonicalJson(overlay)`, recorded in `CheckpointV2.overlayHash`.

## Crawl sets (`runs/sets/<setId>/set.json`, C10)

Every `ariadne crawl` is one crawl set: one snapshot per viewport, run in order under one crawl-lock
acquisition (D9). The runner (`runCrawlSet` in `src/crawl/crawl-set.ts`) writes the manifest to
`<runs root>/sets/<setId>/set.json` atomically (temp file + rename, mode 0600; `sets/` and the set
directory 0700) after every member transition: when the set starts, when a member starts, when its
run directory exists, and when it ends.

```ts
interface ResolvedViewport extends Viewport { class: ViewportClass; source: 'preset' | 'custom' | 'auto' }
interface CrawlSetManifest {
  setVersion: 1; id: string;               // `${target}-${role}-set-${UTC stamp}`
  target: string; role: string; mode: CrawlMode; configPath: string; configHash: string;
  createdAt: string; viewports: ResolvedViewport[];
  members: { viewportName: string; snapshotId: string | null; runDir: string | null;
             status: SnapshotMeta['status'] | 'pending';
             note?: string }[];   // additive to C10, present only when set
  status: 'pending' | 'running' | 'complete' | 'unfinished';
  breakpoints: BreakpointReport | null;
}
```

Types: `src/crawl/crawl-set-types.ts`. Reader: `readCrawlSetManifest` in `src/read/sets.ts`, which
refuses (ConfigError naming the file) unparsable JSON, another `setVersion` or `id`, a viewport
outside 1–10000 px or with an unknown class or source, an unknown member or set status, and a
member snapshot id that is not one.

| Field | Meaning |
|---|---|
| `id` | `${target}-${role}-set-${yyyymmddThhmmssZ}` (`SET_ID_RE`), also the directory name. |
| `mode` | The set's crawl mode (`--mode`, D10 part 3), the mode of every member. `--resume-set` in another mode is refused before the lock. A `budget-exhausted` member (a full-mode overall cap) is finished, like a `complete` one. |
| `configPath`, `configHash` | The absolute `--config` path ('' from the library) and `configHash(cfg)` (the members' `snapshot.configHash`) when the set was created. A resume with a changed config logs a warning. |
| `viewports` | The resolved viewports, in run order. `members[i]` is `viewports[i]`. |
| `members[].snapshotId`, `runDir` | Null until the member's run directory exists. Readers build the run directory as `<runs root>/<snapshotId>` and ignore the `runDir` string (`ariadne features <set-id>` does). |
| `members[].status` | `pending` (not started), `running`, or the snapshot's own status once it ends. |
| `members[].note` | Absent unless something about the member needs saying, e.g. an interrupted member whose `checkpoint.json` was gone and that restarted as a new snapshot (D9). |
| `status` | `running` while the runner runs; then `complete` when every member is `complete` or `budget-exhausted`, else `unfinished`. |
| `breakpoints` | Null unless the set was created with the `auto` viewport spec; then the `BreakpointReport` detection returned, once, before the first member (D9 `auto`). A resumed set keeps it. |

```ts
interface BreakpointReport {              // set.json.breakpoints; `ariadne breakpoints <url> --json` data
  url: string;                            // the page probed (the config's startUrl in a set)
  source: 'stylesheets' | 'matchMedia' | 'mixed';
  unreadableSheets: number;               // sheets whose cssRules threw (cross-origin without CORS)
  widths: number[];                       // breakpoints as min-width boundaries, sorted, 200..2560
  bands: { min: number; max: number | null; pick: number }[];  // one member `auto-<pick>` per band
}
```

| `breakpoints` field | Meaning |
|---|---|
| `source` | `stylesheets`: every sheet was readable. `matchMedia`: some were not and only the resize probe found widths. `mixed`: both passes contributed. |
| `widths` | `max-width: W` is stored as W+1, the first width of the next band. |
| `bands` | [0, w1−1], …, [wn, null], at most 6. `pick` is the largest of 390/768/1440 in the band, else its middle; the open band picks max(min, 1440). |

A member that ends `interrupted` (signal, `--session-limit`, robots.txt refusing the start URL) stops
the set: later members stay `pending`. `ariadne crawl --config <cfg> --resume-set <setId>` resumes an
interrupted member from its checkpoint, then runs the pending ones; `--member <viewport>` runs only
that member.

## Jobs registry (`ARIADNE_HOME/jobs/`, C9)

Long actions (measure, crawl-set chunks, and Epic 2's derive and accept) are jobs. Each has a
mutable status file. The UI polls it through the read library (`loadJob`, `listJobs` in
`src/read/queue.ts`). Types: `src/jobs.ts`.

- `ARIADNE_HOME/jobs/<id>.json` holds one `JobStatus`. Whichever process owns the job rewrites it
  atomically (temp file + rename, mode 0600, directory 0700).
- `ARIADNE_HOME/jobs/<id>.cancel` is the cancel sentinel. Its content is the ISO time of the
  request, and its existence is what counts. `ariadne jobs cancel <id>` always writes it for a
  known job. A queued job has no owner yet, so its status also becomes `cancelled` (written before
  the sentinel). A running job's status file is not rewritten: its owner owns it. The owner stops at
  its next check, and both `loadJob` and every owner write report `cancelRequested: true` while the
  sentinel exists, so a cancel can never put an older status back over the owner's final one. A
  terminal job is returned unchanged.
- The id is `${UTC stamp}-${rand4}` and matches `^\d{8}T\d{6}Z-[a-z0-9]{4}$` (`JOB_ID_RE`). Any
  other name in the directory is ignored. A status file or jobs directory that is a symlink is
  never read.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | the job id (also the file name) |
| `kind` | `measure` \| `crawl-set-chunk` \| `exemplar-batch` \| `curves-derive` \| `curves-accept` | what runs |
| `state` | `queued` \| `running` \| `done` \| `failed` \| `cancelled` | |
| `cycle` | number | +1 per re-queue of a repeating job |
| `queuedAt`, `startedAt`, `finishedAt` | ISO string or null | |
| `pid`, `heartbeatAt` | number / ISO string or null | the owner process and its last heartbeat |
| `cancelRequested` | boolean | set through the sentinel |
| `member` | string or null | the crawl-set member (viewport) this cycle runs |
| `lastRunDir`, `exitCode` | string / number or null | the UI shows only the run id of `lastRunDir` |
| `error` | `{ code: JobErrorCode, message }` or null | the UI shows only the designed text for `code`, never `message` |
| `progress` | `{ phase, done, total \| null, frontier?, states?, coverage? }` or null | |
| `checkpointSec` | number or null | last chunk's checkpoint time |
| `chunksRun` | number, optional | run-queue jobs (crawl follow-ups, review F1): the cycles that ran a chunk, which `repeat.maxChunks` counts; a cycle that only waited (an app version that could not be read, a sign-in to retry, the host load) is not one. Written from the job's first wait or chunk on; a job file without it counts every cycle so far |
| `waitingFor` | `{ reason: 'version' \| 'sign-in' \| 'load', since, member, notBefore }` or null, optional | run-queue jobs (review F4): what a queued job waits for, since when (the first wait of the run, ISO), for which member, and the next try (ISO, or null before the lock: the host load is polled). `queue list` prints it in words (`waiting for the app version of member desktop since <time>, next try at <time>`); the UI shows its own words. null once the job runs a chunk or ends |
| `unverifiedStops` | number, optional | run-queue jobs of a role that signs in (review B-1): `signed out: unverified` stops in a row; written once one happened, 0 after any other chunk end |

`JobErrorCode` is one of `stale-graph`, `lock-held`, `invalid-config`, `not-found`, `running`,
`cancelled`, `crashed`, `app-unreachable`, `sign-in-failed` and `internal`. `app-unreachable`: the run
queue could not read the app's version for `queue.appVersionUnknownLimitSec` in a row, so no chunk ran;
`sign-in-failed`: the sign-in before the chunk failed (for another reason than a refusal) for that long
in a row (crawl follow-ups, review F3; both were `internal` before).

**Measure jobs** (`kind: 'measure'`, ui-measure-action). `ariadne measure --background <run-dir|set>`
registers one with `state: 'queued'`, `cycle: 0`, `member: null` and `lastRunDir` set to the measured
directory (the run directory, or `<runs root>/sets/<setId>` for a crawl set), starts a detached
worker `ariadne measure --job=<id> -- <same argument>` and prints `{ ok: true, jobId }`. There is no
queue file and no crawl lock. The worker sets `running`, `pid` and `heartbeatAt`, reports `progress: { phase: 'measure',
done, total }` with `total` = the states of every member it measures, checks the cancel sentinel
before each state and member, and ends `done` (`exitCode` 0), `cancelled` (`error.code`
`cancelled`) or `failed` with `not-found`, `invalid-config` (a corrupt graph.json, a bad config or
features file) or `internal`. Scores files are written only once everything is measured, so a
cancelled or failed job leaves the previous ones in place. One measure job may be queued or running
per directory and two in all; `--background` answers `{ ok: false, error: { code: 'running' }, jobId }`
otherwise (directories compared by real path). A measure job queued for more than 120 s with no
live process is a ghost too. A worker that cannot open its log fails the job `internal`.

Heartbeat guarantee. Measure runs synchronously, so a timer cannot fire while it works; the worker
heartbeats from inside the work instead. `heartbeatAt` (with `progress`) is rewritten at most twice
a second and at least at the first of these after 0.5 s has passed: after each state, after each
source node of the structural pass (betweenness and Botafogo, each one BFS over the graph), per
declared flow, per auto-flow state and per flow timed in the flows pass (which also checks the cancel
sentinel there), after reading and after parsing graph.json, before each file write, per state and
per flow while scores.json is serialized and written (about 1 MiB per write call) and before its
rename, and while scores.sqlite is built: after its schema, per state and per flow as the rows go in,
before its COMMIT, before deleting the old file and before the rename. So the longest gap is one such
step plus 0.5 s: one BFS, one graph parse, the levels pass, one write call. scores.sqlite is built with
synchronous OFF, so SQLite never waits on fsync (with the default, synchronous FULL, its schema
transaction, cache spills and COMMIT waited 8 to 20 s on a loaded btrfs host, t-041), and it is moved
into place by delete-then-rename rather than a replacing rename ([measure.md](measure.md#scoressqlite)).

The honest guarantee: a heartbeat at least every 5 s, except inside the one rename that replaces
scores.json on a re-measure. On btrfs a rename that replaces a non-empty file starts writeback of the
new file inside `rename()`, and under heavy disk load that one call can take a few seconds (0.3 to
5.2 s for a 12 000-state scores.json with 4 jobs at once beside 16 busy loops and 4 fsync loops).
scores.json keeps that atomic replace because the UI reads it. Under that same load the disk can also
stall every writer on the host at once: once, all 4 jobs waited 4.6 s between two ticks of the
scores.sqlite build, in SQLite's own writes (no fsync involved). No tick can split a single blocked
system call. On a 12 000-state graph, with 4 jobs at once beside
8-16 busy loops and 2-4 fsync loops, the largest gap measured on a first measure was about 1.1 s, and
about 0.5 s (the write throttle) on a quiet host. A 5 s
timer covers the moments outside measure. That is far inside C9's 120 s crash rule (which also needs
a dead pid) and crawl-run-queue's 10-minute stale-heartbeat rule.

- `ARIADNE_HOME/jobs/<id>.log` is the job's own log, written by its worker: created 0600, never a
  symlink, and capped at 1 MiB (the last line is then `log truncated`). The UI never shows it.
- `ARIADNE_HOME/jobs/measure-register.lock` is held for the few milliseconds `--background` takes to
  check the limits and register the job (not the crawl lock). It holds the holder's pid. A lock whose
  pid is dead (or that names no pid after 10 s, or is older than 60 s) is taken over by renaming it
  aside first, and a holder removes the lock only while it is still the file it created, so two
  waiters never delete each other's fresh lock.

A running job whose pid is dead and whose `heartbeatAt` (or else `startedAt`) is older than
120 s is a ghost. So is a running job whose heartbeat is older than 10 minutes, whatever its pid
(SEC MIN-2: a reused pid looks alive; every owner heartbeats at least every 5 s). The next reader
that writes rewrites it as `state: 'failed'`, `error.code: 'crashed'`. Those readers are `ariadne jobs
list` (both rules), `ariadne measure --background` (the 120 s rule) and the run-queue worker, at its
start and before each pick (both rules). The read library itself never writes.

`appVersion` (additive to C9, present only on `crawl-set-chunk` jobs, triage t-031) is
`{ members: { <viewport>: <app version or null> }, change: null | { member, from, to, cycle, refused } }`:
the app version each member's latest chunk saw, and the last change seen between two chunks of one
member (`refused: true` when `queue.appVersionChange: 'refuse'` stopped the job there, with
`error.code: 'stale-graph'`). Since t-044 a change the member's crawler saw during the chunk
(`snapshot.appVersionChanges`) is recorded the same way, with that cycle. Under `warn`
`members[<viewport>]` becomes its `to`; under `refuse` it keeps the version the member recorded on
(nothing of the new build was recorded), `change.to` holds the refused version, and the job fails
`stale-graph` with the crawler's stop reason as the message.

## Run queue (`ARIADNE_HOME/queue/`, C9)

Lock-taking work (crawl-set chunks now, Epic 2's exemplar batches later) is queued. The worker is
`src/crawl/queue.ts`; the CLI is `ariadne queue add|list|rm|run` (`src/cli/queue.ts`).

- `ARIADNE_HOME/queue/<id>.json` holds one `QueueJob`, written once by `queue add` (created exclusively,
  0600, directory 0700) and never changed. Its job has the same id: `ARIADNE_HOME/jobs/<id>.json`.
- `ARIADNE_HOME/queue/worker.lock` is held by the one running worker (the crawl-lock format, 0600). A
  second `queue run` gets `{ ok: false, error: { code: 'lock-held' } }`.

Lock files (the crawl lock and `worker.lock`, `src/lock.ts`) hold `{ pid, startedAt, info, token, boot,
pidStart }`. They are written to a temp file and hard-linked into place, so they are never seen
half-written. `token` is random per acquisition: a holder removes the lock only while it still holds
its token (inodes are reused). `boot` (`/proc/sys/kernel/random/boot_id`) and `pidStart` (the pid's
start time, `/proc/<pid>/stat` field 22) tell the holder from a later process that reuses its pid. A
lock whose holder is not running is stale; it is taken over only inside `<lock>.takeover`, a
short-lived exclusive file that also serializes releases: the lock is re-read there and removed only if
it is still the stale one. A live lock is never renamed or removed (SEC MIN-2).

| Field | Type | Meaning |
|---|---|---|
| `jobVersion` | `1` | |
| `id` | string | `${UTC stamp}-${rand4}` (`JOB_ID_RE`), the file name |
| `kind` | `crawl-set-chunk` \| `exemplar-batch` | only lock-taking work is queued |
| `target` | string | the config's target |
| `setId` | string or null | the crawl set; never null for `crawl-set-chunk` (`queue add` creates a `pending` set, or takes `--set`) |
| `createdAt` | ISO string | |
| `createdBy` | `cli` \| `ui` | `ui` jobs always carry `repeat.maxChunks` (SEC MOD-7) |
| `args` | string[] | the validated `crawl` argv, canonical: one `--name=value` per option, paths absolute; holds the job's caps (`--mode`, `--session-limit`, `--chunk-states`, `--total-states`, `--total-time`) |
| `repeat` | `{ until: 'frontier-empty' \| 'once', maxChunks: number \| null }` | `maxChunks` bounds the cycles that ran a chunk (`JobStatus.chunksRun`); cycles that only waited do not count (crawl follow-ups, review F1; before, it bounded every cycle, so an outage used it up) |

A cycle runs the next member (the one after `JobStatus.member` in the set's viewport order, skipping
`complete` and `budget-exhausted` members) for one session, under one crawl-lock acquisition. After it:
a `once` job, a job whose members are all finished, or one whose `chunksRun` reached `maxChunks` is
`done` (when work is left, the log says `repeat.maxChunks N reached after N chunks in C cycles (W of
them only waited)`); otherwise the job is re-queued as `cycle + 1`, `state: 'queued'`, a new `queuedAt`. A cancel
(the sentinel, polled every 5 s) stops the crawler resumably and ends `cancelled`; a free-space floor
(`queue.minFreeBytes` in the crawl config, default 10 GiB, checked before each cycle and every 50 new
states) ends `failed` with `error: { code: 'internal', message: 'disk floor' }`; a worker SIGTERM puts
the job back to `queued` with the same cycle and member turn. `checkpointSec` is the cycle's delta of
the member's `stats.checkpointSec`.

No unattended loops. A member that ends `interrupted` for any reason but the end of its session
(robots.txt disallows the start URL or its Crawl-delay is over the cap, a start redirect is blocked,
...) fails the job at once: `invalid-config` for robots (a disallowed start, a Crawl-delay over the
cap) and blocked starts (the version probe before the chunk fails the job the same way at once, `the
start page of member X was refused: ...`, when robots.txt disallows the start page, a redirect from it
is refused or the config excludes it; review F2: before, that waited out the version limit), `stale-graph` for an app version change during the session under
`queue.appVersionChange: 'refuse'` (t-044), else `internal` (page timeouts in a row among them,
t-042), with the crawler's stop reason as the message (as a manual crawl reports it). Known limit
(t-042): a timeout on the start page in a member's first session, before any state exists, is still an
error, and the job fails `internal`; re-adding the set retries it. Before each
chunk the worker passes the app version its probe read to the crawler, which compares the pages it
records from with it ([App version during a session](#app-version-during-a-session-t-044)). The worker waits for the host load (`maxLoadAvg`) before it takes the crawl lock. A
cycle that adds no state and completes no chunk is re-queued with `backoff: { stalls, loadWaits?,
notBefore }` (additive to C9) and not run before `notBefore`. If the session was spent paused for the
host load (the crawler paused, i.e. the session's wall time from `chunk.startedAt` minus its crawl
time `chunk.usage.timeSec`, for at least half the session limit or half the session's wall time; or
only when that pause time is unknown, the load was over `maxLoadAvg` in at least half of the worker's
once-a-second samples; the crawler's own pause time wins when known, so a stuck state on a busy host still
stalls; with neither signal the cycle is a stall), `loadWaits` rises and the
wait doubles from 60 s up to 10 minutes; only 24 hours of such cycles in a row (from `loadWaitSince`)
fail the job `internal` ("no progress under sustained load"). Otherwise `stalls` rises
(60 s, then 120 s) and the third stall in a row fails it `internal`, with a message saying that no
state finished within the session limit and to raise `--session-limit`. A cycle whose start-page app
version could not be read where the chunk needs it (`queue.appVersionChange: "refuse"` with a previous
version, or the member's first chunk), or at all because robots.txt cannot be read for now (or whose
session ended `robots unavailable:`, having loaded no page), runs no chunk and is never a stall (review
round 2, N2): it sets
`backoff.versionWaits` (readings that failed in a row) and `versionWaitSince` (the first of them), and
`JobStatus.waitingFor` (`reason: 'version'`), waits 60 s doubling up to 10 minutes, and fails the job
`app-unreachable` ("start page unreadable: ...") once `queue.appVersionUnknownLimitSec` (default 4 hours)
has passed since `versionWaitSince`; a reading that works removes them. (`backoff.waitingFor`, the
same in words, is read in older job files and no longer written; `queue list` and the UI show it while a
queued job has no `waitingFor`.) A sign-in before the chunk that fails
for another reason than a refusal waits the same way (`backoff.signInWaits`, `signInWaitSince`,
`waitingFor.reason: 'sign-in'`) and fails `sign-in-failed` at the same limit (docs/auth.md); a job held
before the lock by the host load has `waitingFor.reason: 'load'` meanwhile. A job of a role that
signs in (D16) also keeps `signInUnused` (additive): when the worker signed the role in, while no chunk
has run on that session yet; a chunk that stops signed out on it fails the job (docs/auth.md). Progress is read from the
member's checkpoint (`totals.states`: the last 64 KiB, then 1 MiB, then the whole file), never from
log text. A wait for a crawl lock held by another crawl is logged once.

The worker writes its messages and the member's crawl log to `ARIADNE_HOME/jobs/<id>.log` (0600). At
1 MiB it is renamed to `<id>.log.1` (replacing the previous one) and a new log starts, so a multi-day
job keeps logging with at most 2 MiB on disk; if the rename fails, the log stops with `log truncated`
and never throws into the crawl. `queue rm` removes both files.

Before a job runs, its queue file must be a regular file owned by the current uid and not writable by
group or others, pass the QueueJob schema, re-parse with the `crawl` argv validator in canonical form
and name the config its set was created with (`set.json` `configPath`); otherwise the job fails
`invalid-config` before any browser starts (SEC MOD-5). A storageState path or its contents never
appears in a QueueJob, a JobStatus, `set.json` or a job log: a job names its crawl config by path only.

**What the UI's Crawl progress view reads** (ui-crawl-progress; no format change). The read library's
`loadQueue()` lists every `JobStatus` of a queue kind whose `QueueJob` file reads as one (exact keys,
at most 64 KiB, never through a symlink), running first, then queued by `queuedAt` then `id`, then
finished ones, newest `finishedAt` first. It writes nothing: a stale running status is shown as it is
until `ariadne jobs list` or the worker marks it crashed. The view reads, per job: `id`, `kind`,
`state`, `cycle`, `member`, `queuedAt`, `finishedAt`, `cancelRequested`, `progress` (`phase`, `done`,
`total`, `states`, `frontier`) and `error.code` (never `error.message`, `pid` or `lastRunDir`'s path);
per QueueJob: `setId` and `repeat` (shown as "until empty · max n"). `loadProgress(runDir)` reads the
running member's `checkpoint.json` only when its first bytes open with `"checkpointVersion": 2`, and
only up to 64 MiB (a larger one is refused before its body is read), caching the result by the opened
file's (dev, inode, size, mtime): `phase` (else `mode`), the explored states, `graph.states.length`,
`frontier.entries.length` and the coverage counts by the one rule. Chunks completed per member are
`SnapshotSummary.chunksCompleted` (`chunk.completed`). The enqueue route reads no `set.json` field
for its argv: it passes ids only. `queue add --set` / `--from-set` from the UI takes `configPath`
(and, for `--from-set`, the viewports) from `set.json` itself, and adds UI jobs under
`ARIADNE_HOME/queue/add.lock` (the crawl lock's file format and token rule). Its SEC MOD-7 refusals are
`error.code: 'running'` with `data.reason` `set-active` (plus `jobId`), `queue-full` or `queue-busy`.
