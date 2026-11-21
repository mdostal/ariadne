# Decisions

## D0: Build vs buy (PANT-1393, 2026-11-16)

**Decision.** Build the core and wrap commodity open-source pieces. The full evidence and per-part table are in [research/README.md](research/README.md).

**We build:**
- the crawler loop
- the state identity and graph model (JSON plus SQLite)
- the measures
- the chart viewer app
- guide routing and the guide API (MCP and HTTP)
- the graph diff

**We use and wrap:**

| Need | Tool | Licence |
|---|---|---|
| Browser driver, accessibility tree with boxes | Playwright | Apache-2.0 |
| Accessibility checks | `@axe-core/playwright` | MPL-2.0 |
| Accessibility checks, second engine | IBM `accessibility-checker` | Apache-2.0 |
| Contrast maths | colorjs.io | MIT |
| Graph viewer and layout | Cytoscape.js + elkjs | MIT; EPL-2.0 |
| On-page highlight | Driver.js | MIT |
| Agent-driven browser sessions | Playwright MCP | Apache-2.0 |
| Real-traffic edge weights (later) | PostHog API | n/a |

**Why:**
- No maintained open crawler produces a per-role and per-viewport state graph with control geometry. Crawljax has been inactive since 2023, and Screen Map is a single-author skill with no geometry.
- The commercial explorers (TestMu Kane, QA.tech, Frigade) keep their maps internal and offer no export. Octomind shut down in 2026.
- No tool computes UI complexity or diffs an app graph.

**Rejected:**
- Shepherd.js and Intro.js: AGPL plus a commercial licence.
- Skyvern: AGPL.
- Crawljax as a base: Java/WebDriver and unmaintained.
- Any hosted QA product as the graph source: lock-in.
- Mermaid as the main chart: limit of 500 edges.

**Still open:**
- No trial installs ran (no dragon access from this run; load above 30). PANT-1387 must confirm the Playwright `ariaSnapshot` + `boxes` approach on flayr.social with a short spike before building on it. *Resolved 2026-11-17 by the spike in D5.*
- A paid benchmark of TestMu Kane Exploration or Frigade needs the founder.

## D1. Crawler design on the D0 base (2026-11-16, PANT-1387)

D0 settled the base: **Playwright from scratch, Crawljax for ideas only** (it has been unmaintained
since 2023 and is Java/WebDriver). D1 does not reopen that question. It records how the crawler
applies D0, in TypeScript run with `tsx` (no build step).

**Ideas taken from Crawljax and adapted:**

| Crawljax idea | Ariadne |
|---|---|
| DOM state + comparators | State = normalized route + dialogs + selected tabs + the set of (role, normalized accessible name) of visible controls; sha256 → 16 hex chars. Near-duplicates on the same route merge (Jaccard ≥ 0.85, both sides changed); a strict superset (an opened menu) stays its own state. We do not hash DOM strings: on React/Next.js, class names, carousels and counters make them unstable. |
| Candidate clickables | Every interactive element from the in-page collector (native controls plus ARIA roles), outermost only. See D5 for why the collector, not `ariaSnapshot`, does the capture. |
| Crawl conditions | `excludeRoutes`, safety classification (risky controls become edges but are never pressed), and per-route and per-state caps. |
| Back-tracking via index reload | `reach(state)`: go to the state's entry URL; if that does not reproduce the signature, reach the parent and replay the action that first led there. |
| Budgets | `maxStates`, `maxDepth`, `timeLimitSec`, `perRouteCap`, `maxActionsPerState`, plus a resumable checkpoint after every state. |

Playwright supplies what D0 asked for: role+name locators (`getByRole`), phone and touch
emulation, request interception (to block analytics and every mutating request), and
`storageState` for the Clerk test roles on dev.flayr.social.

As D0 says, an LLM may later label states or fill forms. It never drives the crawl, because the
map must be repeatable so that we can diff it over time.

## D2. Storage: one JSON file plus one SQLite file per snapshot

JSON is the canonical, diffable artifact, and it is what the crawler resumes from. SQLite (via
`node:sqlite`, no native dependency) is the queryable copy for the Measure and Chart stages. Both
are written atomically (temp file plus rename). Schema: [graph-schema.md](graph-schema.md).

The JSON readers live in `src/read` (`readGraphJson` is in `src/read/graph-json.ts`, and
`src/store.ts` re-exports it for existing callers). Nothing under `src/read` imports `node:sqlite`
or `src/store.ts`, so the UI, which reads only through `src/read`, never pulls `node:sqlite` into
its bundle; `test/read.test.ts` walks the import graph and fails if it becomes reachable. SQLite
stays the queryable copy, written by `src/store.ts`.

`src/read` trusts its roots and nothing a caller passes. Ids are validated (`src/read/validate.ts`),
paths are confined to the runs root, and nothing below the root is reached through a symlink: a
symlinked run directory or graph file is not found, whether it points outside or inside the root.
Each file is read through one descriptor that is checked after the open (same device and inode as
the expected path, and on Linux the path `/proc/self/fd` reports), so a link swapped in between the
path check and the open is refused. The trust assumption that remains is write access to the runs
root as the same user: whoever has it can change what a snapshot says (edit `graph.json`, replace a
screenshot file), but cannot make the library return a file from outside the root. Two limits are
known. `screenshotPath()` returns a path, not a descriptor, so its caller opens the file later and
the same assumption covers the time in between. On a platform without `/proc`, only the device and
inode comparison runs, and a second swap timed inside that comparison could defeat it.

## D3. Safety is a classification, not a hope

Before acting, every control is classified (`src/safety.ts`): session, download, outbound link,
outbound auth, destructive name, form submit, or action verb on a button. Classified controls are
recorded as blocked edges (`activated: false`) and never pressed. A second net sits in the
network layer: every non-GET/HEAD/OPTIONS request is aborted (`blockMutatingRequests`), as are
third-party analytics and ad pixels. Typing never presses Enter. Native dialogs are dismissed,
downloads are refused, and service workers are blocked. When in doubt, the rules block: a missed
edge is cheap, while a real post or payment is not.

## D4. Politeness is enforced in code

There is one crawl per machine (a lock file) and one browser and page per crawl. A delay of at
least 250 ms between actions is enforced by validation (flayr uses 1000 ms). The crawler pauses
while the host's 1-minute load average is above `maxLoadAvg` (30 on dragon); pause time does not
count against the time budget. `--session-limit` lets a long crawl run as several short, resumable
invocations.

**Amended 2026-11-21 (screenshots).** The delay is a pause before each action and each navigation
(`politePause()` in `src/crawler.ts`), no longer a sleep after the page settles. Its length is
unchanged. A new state is now shot at the moment of its final collect, and a sleep in between would
let the page drift away from the recorded boxes. Screenshot and checkpoint time are crawl time and
count against the time budget; only the host-load pause does not.

**Amended 2026-11-20 (host rule).** The lock path resolves in this order: `ARIADNE_LOCK`, then
`ARIADNE_HOME/crawl.lock`, then `~/.ariadne/crawl.lock` (`defaultLockPath()` in `src/lock.ts`).
The lock is still not re-entrant; only its default path moved. Only crawls take it: Measure, the
read library and the UI never do. The lock is machine-wide only among crawls that resolve the same
lock path: a crawl started without `scripts/env.sh` (or without `ARIADNE_HOME`) falls back to
`~/.ariadne/crawl.lock` and would not exclude one that uses the `/pantheon` path, so on dragon
always run through `scripts/env.sh`.

On dragon, agents run Ariadne only through `scripts/env.sh <command>`. It exports `TMPDIR`,
`ARIADNE_HOME`, `PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `UV_CACHE_DIR` and a sandbox `HOME`,
all under `/pantheon`, and refuses any of them, and `ARIADNE_LOCK` or `ARIADNE_RUNS`, pre-set to a
path outside `/pantheon/`.
`ARIADNE_HOME` is one fixed path (`/pantheon/shared/ariadne/home`), never per checkout, so every
checkout shares one lock and the one-crawl-per-machine rule holds. When `HOME` or `TMPDIR` is
outside `/pantheon`, `npm test` stops before any test file runs with "run tests via scripts/env.sh"
(`scripts/check-test-env.mjs` as `pretest`; the first host-rule test makes the same check). It ends
by checking that the sandbox `HOME` is still empty (`scripts/check-sandbox-home.mjs`).

`src/paths.ts` resolves the roots (`ARIADNE_HOME`; the runs root is `ARIADNE_RUNS`, else the
config's `outDir`, else `runs`) and is the only place that creates Ariadne's files:

- `target`, `role.name` and viewport names must match `^[a-z0-9][a-z0-9-]{0,63}$` (`SLUG_RE`),
  checked when the config loads. Paths built from them go through `confine(root, path)`, which
  follows `..` and symlinks and throws when the result is outside the root. A `--resume` directory
  is confined to the runs root the same way, before the lock is taken.
- Directories are created 0700 (`ensurePrivateDir`) and files 0600 (`writePrivateAtomic`), with the
  mode set explicitly so the umask does not matter. This covers `ARIADNE_HOME`, the lock, each run
  directory and the files in it. `ARIADNE_HOME/secrets/` is 0700 from its first use.

## D5. State capture: keep the in-page collector; `ariaSnapshot` agrees with it (2026-11-17, PANT-1387)

**Open item from D0.** Confirm `page.ariaSnapshot({ mode: 'ai', boxes: true })` on flayr.social
before building on it.

**Spike.** `spikes/aria-snapshot.ts` (Playwright 1.64.1, run on dragon 2026-11-17, load < 30, one
browser, mutating requests blocked, nothing clicked) loads four flayr.social signed-out pages at
both viewports. On each page it runs the collector, `ariaSnapshot` (YAML) and `ariaSnapshotJSON`
(same tree as JSON), then compares the sets of (role, normalized name). Raw output:
`spikes/aria-snapshot-result.json`.

| Page | Viewport | Collector visible+folded | `ariaSnapshot` interactive | Same (role, name) keys | Collector ms | ariaSnapshot JSON ms / YAML ms |
|---|---|---|---|---|---|---|
| `/` | desktop | 97 | 97 | 72 / 72 | 294 | 324 / 690 |
| `/help/features` | desktop | 220 | 220 | 144 / 144 | 496 | 497 / 811 |
| `/help/features/connect-accounts` | desktop | 114 | 113 | 99 / 100 | 512 | 304 / 589 |
| `/pricing` | desktop | 57 | 57 | 44 / 44 | 501 | 988 / 2299 |
| `/` | phone | 82 | 82 | 63 / 63 | 1199 | 1307 / 1996 |
| `/help/features` | phone | 212 | 212 | 143 / 143 | 406 | 404 / 604 |
| `/help/features/connect-accounts` | phone | 104 | 103 | 96 / 97 | 599 | 290 / 506 |
| `/pricing` | phone | 49 | 49 | 41 / 41 | 116 | 503 / 682 |

**What the spike confirmed.** `ariaSnapshot` works on flayr. Every interactive node had a `ref` and
a `box`, every link had its `url`, and all 10 sampled refs resolved through
`page.locator('aria-ref=…')`. Its control set matches the collector's: same counts, and the same
(role, name) keys on 7 of 8 pages. The one difference is a "Read the full guide" disclosure
(`<summary>`). The collector records it as a button. `ariaSnapshot` shows it only as a pointer
`generic`, so it is not a candidate action there. Because the two agree, the collector's accessible
names are the ones Playwright itself computes, and the role+name selectors are sound.

**Why the collector stays the capture source:**

- **Safety needs DOM facts that `ariaSnapshot` does not expose.** These are `inForm`, `isSubmit`,
  input `type`, link `target` and `download` (D3). Fail-closed classification would need a second
  DOM pass anyway.
- **Hidden controls.** `/help/features/connect-accounts` has 277 controls, and 163 of them are
  hidden (collapsed sections). `ariaSnapshot` leaves those out. The map records them as
  `visibility: hidden`, which Measure will need.
- **Fallback selectors and signature tuning.** `data-testid` (237 on connect-accounts) and the CSS
  path are fallbacks after role+name. `ignoreSelectors` regions (carousels) need DOM ancestry.
- **Cost.** `settle()` collects several times per state until two signatures match. Against
  `ariaSnapshotJSON`, the collector was faster on 5 of 8 pages, tied on 1 and slower on 2. YAML
  `ariaSnapshot` was slower than the collector on 7 of 8 pages, up to 4.6× (desktop `/pricing`).
  Running both on every settle would roughly double capture time.

**Where `ariaSnapshot` comes in.** The Guide stage, through Playwright MCP refs, which D0 already
lists. Per-screen structural diffs, through `toMatchAriaSnapshot`, in the Diff stage. To revisit:
if a later Playwright adds the DOM facts above, switch the capture to `ariaSnapshotJSON` and keep
the collector only for safety facts. Re-run `npx tsx spikes/aria-snapshot.ts <urls>` to check
that the two still agree.

## D6. Screen Map and FragGen: what was taken (2026-11-17, PANT-1387)

- **Screen Map** (MIT, `555cider/agent-skills`). We took the ideas and no code. Taken: a route
  template plus a structural signature (`normalizeRoute` turns id segments into `:id`), overlays
  (dialogs, menus, tabs) as their own states, and fail-closed safety classes (D3). We did not
  adopt its `map.json` schema: it has no role, viewport or box, which are core to Ariadne.
  `docs/graph-schema.md` adds them and keeps a similar states/edges shape, so an exporter to
  `map.json` stays cheap if we ever want one.
- **FragGen** (fragment-based state equivalence). Not adopted yet. Ariadne gets a similar effect
  in two cheaper ways. The signature is a set of controls rather than a DOM tree, so shared
  Next.js layout chrome adds the same keys to every state on a route. Near-duplicate merging
  (Jaccard ≥ 0.85) and `ignoreSelectors` absorb regions that rotate. Revisit if the signed-in
  dev.flayr.social crawl shows state blow-up from shared layouts.
