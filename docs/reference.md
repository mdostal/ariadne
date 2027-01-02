# Ariadne reference

The full reference for the CLI, configs, the UI and the safety rules. Start with the
[README](../README.md) for what Ariadne is and a quick start; this page is the detail behind it.
It was the project README until the 0.3.0 release, so it also records the design history
(the PANT ticket numbers are the owner's tracker).

> **Paths.** Commands below are written as `scripts/env.sh <command>`. On the maintainer's host that
> keeps every write under `/pantheon`; anywhere else it keeps them under the folder set by
> `ARIADNE_HOST_ROOT` (default: `.scratch/host` in your checkout). See
> [contributing-tests.md](contributing-tests.md).

Ariadne gave Theseus the thread that maps the labyrinth and leads you through it. This repo does both for an app's UI.

## What it does

1. **Map.** Crawl a running web app as real users of each role (signed out, new trial, paid, admin), at desktop, tablet and mobile viewports (or any size). Record every screen state, every action that leads from one to another, and where each control sits on screen.
2. **Measure.** For every screen: number of interactive controls, text density, depth from the start, required vs optional fields, modals, contrast problems (light and dark). For every key flow ("sign up and publish a first post", "build a campaign", "connect an ad account"): steps, clicks, typing, screens, and branches.
3. **Chart.** One graph of the whole app (screens as nodes, actions as edges), coloured by complexity, with each main flow as a highlighted path and its step count. Sort and filter: "pages with 100+ controls", "main flows over 10 steps", "dead ends".
4. **Guide.** Keep the graph as memory: each control's route, label, role and placement. Agents (in-app help, chat, MCP) use it to answer "how do I…", highlight the next control on the real page, and walk a person through a flow step by step.
5. **Diff.** Re-run after every release and show what got simpler or more complex, and which flows got longer.

## First target

flayr (https://flayr.social and dev.flayr.social), using our own test accounts only.

## Prior art and build-vs-buy (checked 2026-11-16, PANT-1393)

Full research: [docs/research/](research/README.md). Decision: [docs/decisions.md](decisions.md) (D0).

**Closest existing work:**
- **Crawljax** (Apache-2.0): open-source crawler that outputs a state-flow graph of DOM states and transitions. It has no complexity metrics and has not been maintained since 2023, so we take ideas from it, not code.
- **Screen Map** (MIT agent skill, `555cider/agent-skills`): a CDP crawler writing a `map.json` of screens and actions, with `route --to` and Mermaid output. It is the closest design, but it stores no role, viewport or control geometry, and it has one author.
- **TestMu AI Kane Exploration** (hosted, Max plan): explores an app and keeps a map of screens, states and flows. The map lives only in their cloud with no export, and it has no complexity metrics.
- **Frigade** (SaaS, ELv2 SDK): a browser agent maps the app and generates on-demand tours. The map is internal and it cannot be self-hosted.
- **arXiv 2410.17258**, "Representing Web Applications As Knowledge Graphs": states as nodes and actions as edges. A research concept with no code.
- **Digital adoption platforms** (WalkMe, Pendo, Appcues, Userpilot, Chameleon, Whatfix): mostly hand-built or prompt-built tours. Their APIs only start pre-authored tours by ID.

**What we wrap:**

| Part | Tool |
|---|---|
| Browser driver and accessibility tree with boxes | Playwright |
| Accessibility checks | axe-core, IBM accessibility-checker |
| Contrast (WCAG 2 and APCA) | colorjs.io |
| Chart | Cytoscape.js + ELK |
| On-page highlight | Driver.js |
| Agent sessions | Playwright MCP |
| Real-traffic weights (later) | PostHog |

**The gap we own:** an open, queryable UI state graph per role and viewport, with every control's role, name, selector and geometry. On top of it: complexity measures per screen and flow, a whole-app chart coloured by them, agent guide routing over the graph, and a release-to-release graph diff. No product does map + measure + chart + guide + diff, or exposes its map as data.

## Status

**Map** (the crawler and graph model) is built on the D0 base: Playwright from scratch, with
Crawljax's ideas. [docs/decisions.md](decisions.md) D1–D6 cover the crawler design. D5 is the
`ariaSnapshot` spike on flayr.social: the in-page collector stays the capture source, and
`ariaSnapshot` agrees with it. [docs/graph-schema.md](graph-schema.md) is the snapshot
format. **Measure** writes raw values to `scores.json`: the leaves of every state and, per flow, its
resolved path, relative timings and path-cost leaves ([docs/measure.md](measure.md)).

**Digest** is built (PANT-1388, D13; it was `ariadne measure` on main before the merge). Per screen
it reports controls (total and above the fold), words, sections, form fields (required and
optional), depth, modals and links out. A 0-100 complexity score is built from those, with weights
and scales in config. Per flow it reports steps, clicks, typing fields, screens, branches and dead
ends. Thresholds flag heavy screens and long flows. [docs/measures.md](measures.md) has every
definition and the reasons for the weights. Its contrast pass (`ariadne contrast`: axe contrast
failures in light and dark) revisits each state by its entry URL inside the crawl safety layers.

**Chart** is built (PANT-1389, D14). `ariadne chart` turns snapshots into a static, publishable
site. Screens are nodes, coloured by complexity score and sized by control count. Actions are
edges, and nav areas are boxes. It has filters ("controls > 100", "flows > 10 steps", dead ends,
role, viewport), search, a details panel with the screenshot, controls and measures, flow
highlighting, a table view, phone layout and PNG/SVG export. See [docs/chart.md](chart.md).

**Guide** is built (PANT-1391, D15). `GET /route?goal=…&from=…` answers "how do I…" with the
shortest route from the current screen. Every step carries the control's selector, label,
Playwright locator and placement. A client script highlights the next control on the live page
(Driver.js, or a built-in ring), checks it by role and name, and moves on as the person acts. It
re-routes when the control is gone and reports drift and breaks. An MCP server gives agents the
same answer. The guide never presses anything; risky final steps are left to the person. See
[docs/guide.md](guide.md).

**Diff** is built (PANT-1392, D19). `ariadne diff --previous` compares a new snapshot (or every
member of a crawl set) with the last earlier one of the same target, role and viewport. It reports
screens and routes added or removed, screens that got more or less complex, main flows that got
longer or shorter, new contrast failures, new risky controls and dead ends. It writes `diff.json`
and a markdown report for the release ticket. The re-crawl after each flayr release is a Pantheon
ticket per release, never a cron. See [docs/diff.md](diff.md).

Run summaries live in [docs/runs/](runs/).

## Using the crawler

Needs Node 24+ and Playwright's Chromium.

**Host rule.** On dragon, run everything as `scripts/env.sh <command>`: `npm install`, the
Playwright install, the tests and every crawl. It exports `TMPDIR`, `ARIADNE_HOME`,
`PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `UV_CACHE_DIR` and a sandbox `HOME`, all under
`/pantheon`, so nothing lands in `~` or `/tmp`. It refuses any of them, and `ARIADNE_LOCK` or
`ARIADNE_RUNS`, pre-set to a path outside `/pantheon/`. `. scripts/env.sh` exports the same
variables into the current shell. It also sets `DBUS_SESSION_BUS_ADDRESS=disabled:`, so no tool
autolaunches a D-Bus daemon that would leave `/tmp/dbus-*` behind. Plain `npm test` stops before any
test runs with "run tests via scripts/env.sh", and `npm test` fails afterwards if the run left
anything in `HOME` or Chromium or Playwright entries in `/tmp`. New `/tmp/dbus-*` sockets only get a
warning, since other apps running as the same user (Bambu Studio) create them mid-run.

```sh
scripts/env.sh npm install
scripts/env.sh npx playwright install chromium
scripts/env.sh npm test           # unit + integration tests (local fixture app, no network)
scripts/env.sh npm run typecheck

# Crawl: one target and role at each viewport -> one crawl set, one snapshot per viewport in
# runs/<snapshot-id>/, and the set manifest in runs/sets/<set-id>/set.json. One lock for the whole set.
# (on dragon, put scripts/env.sh in front of each command below)
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewports desktop,tablet,mobile
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop        # a set of one
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewports 1000x700,1200x800,touch

# Long crawls in short, resumable invocations (stops cleanly; Ctrl-C/SIGTERM do the same). A member
# stopped by the session limit stops the set; --resume-set resumes it, then runs the pending members.
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewports desktop,tablet,mobile --session-limit 500
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --resume-set flayr-signed-out-set-<stamp> --session-limit 500
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --resume-set flayr-signed-out-set-<stamp> --member tablet

# Full mode: the resumable "forever" crawl, one chunk per invocation. maxStates/maxDepth/timeLimitSec
# do not apply; it runs until the frontier is empty (complete) or an overall cap is reached.
# flayr costs ~15 s of crawl time per state (docs/runs), so a 30-minute chunk is ~120 states.
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --mode full --session-limit 1800
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --resume-set flayr-signed-out-set-<stamp> --mode full --session-limit 1800
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --mode full --session-limit 1800 \
  --chunk-states 100 --total-states 3000 --total-time 36000

# Signed in (docs/auth.md) and pinned to one preview deployment (docs/pinned-crawls.md): record the
# pin, sign the Clerk dev test user in (the secret key only in this child's environment), then queue.
npx tsx src/cli.ts pin record --name flayr --repo firefly-events/flayr --pr <n>
npx tsx src/cli.ts auth --config configs/flayr-pin-trial.json [--if-stale]
npx tsx src/cli.ts queue add --config configs/flayr-pin-trial.json --viewports desktop,tablet,mobile --mode full --session-limit 1800 --repeat until-empty

# Summary: counts + top 20 heaviest screens by control count
npx tsx src/cli.ts summarize runs/<snapshot-id>/graph.json --out docs/runs/<date>-<target>-<role>-<viewport>.md
```

Measure a finished snapshot (raw leaf values; see [docs/measure.md](measure.md)):

```sh
npx tsx src/cli.ts measure runs/<snapshot-id>          # writes scores.json + scores.sqlite, prints states ranked by controls
npx tsx src/cli.ts measure runs/<snapshot-id> --show   # ranking from the existing scores.json; refused when stale
npx tsx src/cli.ts measure runs/<snapshot-id> --json   # { ok, data | error } envelope on stdout
npx tsx src/cli.ts measure runs/sets/<set-id>          # a crawl set: every crawled member, then runs/sets/<set-id>/scores-set.json
npx tsx src/cli.ts measure <set-id>                    # the same, with the set found under the runs root
npx tsx src/cli.ts measure runs/<snapshot-id> --measure-config configs/<target>.measure.json
```

`measure` also writes the `flows` block of `scores.json`: one record per flow (an `auto:<state>` flow
to every state, plus the flows the measure config declares) with the chosen path, the fewest hops, a
relative predicted time per engine (A: KLM and Fitts; B: Cogulator's operator times, on the same path) and the nine `path.*` leaves (steps, clicks, typed characters,
selects, scrolls, screens, branches, seconds, fewest hops). `configs/<target>.measure.json` holds the
target's flows and its engine presets. Measure uses `--measure-config`, else the file next to the
crawl config of the snapshot's crawl set, else `configs/<target>.measure.json` of this checkout
(whatever the working directory). With no file it measures the auto flows with the built-in presets (`mouse@1` on desktop,
`touch@1` on tablet and mobile). `configs/flayr.measure.json` is the one for flayr.

Measure never takes the crawl lock, so it runs alongside a crawl. `--top N` limits the ranking
(default 20). For a crawl set, members not crawled yet are skipped (`skipped <viewport>: not crawled`)
and the set file holds the member hashes and the cross-viewport same-route index
([docs/measure.md](measure.md#crawl-sets-and-scores-setjson)).

Derive the feature inventory of a finished snapshot (navigation entries, their route-prefix subtrees
and the dialogs and wizards reached from them; see [docs/measure.md](measure.md#features)):

```sh
npx tsx src/cli.ts features runs/<snapshot-id>          # writes features.json
npx tsx src/cli.ts features <set-id> --json             # every finished member of runs/sets/<set-id>; { ok, data | error }
```

`features` never takes the crawl lock either. Feature ids are `featureIdFor(routePrefix, navLabel)`,
stable across crawls of an unchanged app.

Viewports (D9): presets `desktop` (1440x900), `tablet` (768x1024, touch) and `mobile` (390x844,
touch; `phone` is an alias), a name from the config's `viewports` (a config entry under a preset name
changes its size and keeps its class), `WxH`, `WxH,touch` (named `WxH-touch`), or `auto`. In `--viewports` a
bare `touch` belongs to the size before it. `--viewports auto` detects the start page's CSS breakpoints
once, under the set's lock, crawls one member per breakpoint band (`auto-<width>`, e.g. `auto-768`,
`auto-1440`) and records the report in `set.json.breakpoints`.

```sh
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewports auto
npx tsx src/cli.ts breakpoints https://app.example.com/ --json   # { ok, data: BreakpointReport | error }
```

`breakpoints <url> [--config <file>]` loads one http(s) page read-only (robots.txt first, GET requests
only, nothing clicked or typed, popups never opened), reads the media queries of its style sheets and,
when a cross-origin sheet is unreadable, resizes the viewport to find where the layout changes. It
takes no crawl lock. The default is `--viewport desktop`. `--member <viewport>`
runs only that member of the set; `--resume <runDir>` still resumes one snapshot (inside its set, or, for a
snapshot outside any set, at its own stored viewport in a new set of one; a checkpoint from before checkpoint v2,
which includes every pre-crawl-set one, is refused: re-crawl); it takes no `--viewports`,
and a `--viewport` must name the checkpoint's own viewport.

Measure config: `--measure-config <file>` names the target's measure config; without it the crawl
uses `<config dir>/<target>.measure.json` when that file exists, else none. The file is validated
before anything runs (see [docs/flows.md](flows.md)), and the crawler records which state first
reaches each declared flow's goal, read-only: the crawl order does not change.

Priorities: the crawler explores known states by priority, highest first, ties in discovery order
(docs/decisions.md D10). `configs/<target>.priorities.json` next to the crawl config (or
`--priorities <file>`) supplies route rules, and each repeatable `--priority <pattern=weight>` adds
one after them, e.g. `--priority '/about*=10' --priority '/legal*=-5'`. A flag's pattern is an exact
route or a glob (split at the last `=`), never a regex, and the weight is a number between -1e6 and 1e6. A
state's priority is the sum of the weights of the rules matching its route. With no rules, a crawl
explores in plain breadth-first order. Rules and non-default `frontier` weights are part of `configHash`. `checkpoint.json` is
checkpoint v2 (docs/graph-schema.md); a checkpoint written before it cannot be resumed: re-crawl.

Live priorities (D10 part 5): `ariadne priorities` edits the target's uncommitted overlay,
`ARIADNE_HOME/targets/<target>/overlay.json` (under `/pantheon` on dragon, never in the repo; the UI
writes through the same command and never touches tracked config). A running crawl re-reads it at
every checkpoint and re-scores its frontier when it changed, so a priority takes effect without a
restart; overlay rules come after the config's. It never takes the crawl lock. Use the `--name=value`
form for every option (a value that starts with `-` needs it: `--weight=-5`), and `--` before an id.
A route is an exact route or a glob of at most 200 characters and 8 `*`, never a regex; a weight is
between -1000 and 1000. The overlay is not part of `configHash`; `checkpoint.json` records its
`overlayHash`.

```bash
scripts/env.sh npx ariadne priorities set --target=flayr --route='/help*' --weight=-20 --json   # {"ok":true,"data":{"id":"p-…"}}
scripts/env.sh npx ariadne priorities set --target=flayr --feature=billing --weight=50 --source=ui
scripts/env.sh npx ariadne priorities list --target=flayr --json
scripts/env.sh npx ariadne priorities rm --target=flayr --json -- p-1a2b3c4d
```

Suggested flows (docs/flows.md, "Accept loop"): the crawler writes each run's `suggestions.json`;
`ariadne flows` accepts or rejects them into the same uncommitted overlay (`acceptedFlows`,
`suggestionStatus`) and never writes `suggestions.json`. An accepted suggestion becomes the flow
`sugg-<first 8 hex of its id>`: a running crawl walks towards it from its next checkpoint (in
`--mode flows` or `--flows-first`), and `ariadne measure` adds it to the measure config it uses (a
flow of `configs/<target>.measure.json` with the same id wins), so scores measured before an accept
read as `measure-config-changed`. `list`, `accept` and `reject` take a crawl set id (`--set`);
`--priority` is an integer from -100 to 100. `rename` (allowed while no rating in
`ARIADNE_HOME/ratings/<target>.jsonl` references the flow) and `export` (appends the accepted flows,
sorted by id, to an existing measure config: default `configs/<target>.measure.json`) are run by a
person only: with `ARIADNE_CALLER=ui` they exit 2. `list` orders suggestions by score, then the earliest
`firstSeenAt` across the set's members, then id.

```bash
scripts/env.sh npx ariadne flows list --set=flayr-signed-out-set-20261124T101500Z --status=new --json
scripts/env.sh npx ariadne flows accept --set=flayr-signed-out-set-20261124T101500Z --priority=3 --json -- 1a2b3c4d5e6f7a8b
scripts/env.sh npx ariadne flows reject --set=flayr-signed-out-set-20261124T101500Z --json -- 9f8e7d6c5b4a3210
scripts/env.sh npx ariadne flows rename --target=flayr -- sugg-1a2b3c4d create-campaign
scripts/env.sh npx ariadne flows export --target=flayr        # then review the diff of configs/flayr.measure.json
```

Modes (docs/decisions.md D10 parts 3 and 4): `--mode bounded` (the default) caps a crawl by
`budget.maxStates`, `timeLimitSec` (both counted across resumes) and a hard `maxDepth`. `--mode full`
ignores those three and needs `--session-limit SEC`, which is one chunk: each invocation runs one
session and stops, `interrupted`, to be resumed with `--resume-set` (or `--resume`) and the same
`--mode full`. `--chunk-states N` also ends a chunk after N new states. `--total-states N` and
`--total-time SEC` (crawl time) are optional overall caps across every chunk; without them a member
still stops at `budget.hardMaxStates` (config only, default 5000, at most 5000, cannot be switched off: graph.json and
checkpoint.json are each one JSON string, and past about 8,000 states they can pass V8's maximum string length;
docs/graph-schema.md, "Size limit"). Every mode also stops at a size ceiling, once checkpoint.json reaches 80% of
that limit in characters or UTF-8 bytes (`size-ceiling: ...`), so a denser site still ends with both files written. A capped
member is `budget-exhausted` (`total states N`, `total time Ns`, `hard state ceiling` or `size-ceiling: ...`) and a further
resume stops at once (after a refused size-ceiling write it redoes that one step first); an empty frontier is `complete`. In full mode `maxDepth` is only the frontier's
depth penalty (`frontier.depthPenalty x depth`) and never prunes. `--chunk-states`, `--total-states`
and `--total-time` need `--mode full`; `--max-states`, `--max-depth` and `--time-limit` are refused with
it, and a checkpoint or set is resumed only in the mode it was started in. These errors exit 2 before
the lock. In full mode `checkpoint.json`'s `chunk.completed` counts finished chunks (a stop request or an
error does not count; bounded crawls keep it 0); the queue and the UI read it. perRouteCap, maxActionsPerState, excludeRoutes, robots
and every safety and politeness rule apply in every mode.

`--mode flows` (D10 part 4) walks towards each flow declared in the measure config
(`configs/<target>.measure.json`): a goal heuristic orders the frontier by how much a state's route,
title, headings and link text share with the flow's `to`/`via` patterns, and after
`frontier.plateau` explores (default 25) without progress it falls back to expanding the flow's
feature in full-mode order. It has bounded's caps (`maxStates`, `timeLimitSec`; `--session-limit` is
optional; new states also stop at `budget.hardMaxStates`), `maxDepth` is only a penalty, and it ends `complete`
once every flow is reached. That `complete` means the walkthroughs are done, not that the app is fully
mapped: unexplored states are left (the stopReason counts them). Term overlap only helps when the goal's
words appear on the way, so a goal named only on its own page needs a `via` stop that names a page before it. A risky
goal control (a Publish) is reached by seeing it, never by pressing it. `runs/<id>/walkthroughs.json`
lists each flow `reached` (with the state, the path from the start and the states explored) or
`not-found` (`pending` while a crawl is interrupted). `--mode full --flows-first` runs that walk as a
first phase of a full-mode crawl, then keeps mapping everything (`checkpoint.json` `phase` `flows` ->
`full`); a flow it never reaches is `not-found` once the full phase ends. `--flows-first` needs
`--mode full`. Joined flows are never walked. Every crawl also writes `features.json` when it ends.

**Suggested flows.** Every crawl, in every mode, proposes candidate flows as it goes and prints each
new one (`  suggest <id> <name>`): controls named with a creation verb ("New campaign", "Add
question"), form submits, the last step of a wizard, "Create ..."/"New ..." dialogs, and a hub's
entry into an unexplored part of the app (betweenness, computed every 25 new states and at the end).
They are written to `runs/<id>/suggestions.json`, which only the crawler writes; ids stay the same
across viewports and re-crawls, and `--resume` keeps every earlier one. The suggester only reads
what was captured: it never presses, types or navigates. Accepting or rejecting a suggestion goes
to the target overlay, never to the file. Config: `"suggest": { "enabled": true, "betweennessEvery":
25 }` (both are left out of `configHash` at these defaults). Rules, ids and score:
[docs/flows.md](flows.md#suggester).

```bash
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --mode flows
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --mode full --flows-first --session-limit 1800
```
### Digest of a snapshot

`ariadne digest` is the weighted 0-100 score per screen (it was `ariadne measure` on main;
`ariadne measure` above is the leaf-based one).

```sh
# Digest: no browser, no lock. Writes measures.json and the screen_measures / flow_measures /
# contrast_failures tables into graph.sqlite.
npx tsx src/cli.ts digest --config configs/flayr-signed-out.json runs/<snapshot-id> --md docs/runs/<date>-measures.md [--top 20]
```

```sh
# Contrast: revisits each state by its entry URL, once per theme, and writes runs/<id>/contrast.json.
# Takes the crawl lock; resumable. The digest joins the report (or one named with --contrast <file>).
npx tsx src/cli.ts contrast --config configs/flayr-signed-out.json runs/<snapshot-id> [--max-states 50] [--session-limit 500]
```

The contrast pass loads the target again, so it runs inside the crawl safety layers: every page is
the probe browser's (`src/crawl/probe-browser.ts`). It obeys the config like a crawl (robots.txt,
`safety.allowedOrigins`, `excludeRoutes`, the polite pauses), sends GET, HEAD and OPTIONS only,
and never clicks: a state without an entry URL is skipped and counted
([docs/measures.md](measures.md#contrast-pass)).

### dostal-tools UI judge

```sh
# Compliance (legal items + axe), motion options and the CTA check from the pinned dostal-tools checkout; writes runs/<id>/tools-judge.json.
scripts/env.sh scripts/dostal-tools.sh
npx tsx src/cli.ts judge runs/<snapshot-id> [--compliance-url https://site/] [--profile sells,email,ai] [--no-cta]
npx tsx src/cli.ts summarize runs/<snapshot-id>   # the report then has "Compliance", "Motion options" and "Calls to action" after the dead clicks
```

Rules, the file format (J1) and what it touches: [docs/judge.md](judge.md) (D23, and D24 for the CTA check).

### Motion catalogue pin

The public motion option catalogue of dostal-tools (MIT, D24) is pinned by tag and commit in
`configs/motion-catalogue.json` (`repo`, `tag`, `commit`, and the `catalogue` and `budget` paths in that repo).

```sh
# Shallow, sparse fetch of the pinned commit into <ARIADNE_HOME>/deps/motion-catalogue/<commit> (ARIADNE_HOME must
# be absolute; env.sh sets it). Checked out: the catalogue's folder motion-kit/catalogue/dist/ (the built catalogue
# and its demos, for the offer), the budget file and LICENSE. The pinned files must be `100644 blob` in the commit
# (never a symlink) and match their blobs on disk, and the checkout must be clean, on a fresh fetch and on every
# later run: a folder from an earlier layout, or one changed since, is checked out again from its own objects (no
# network), and refused if it still does not match. A folder on another commit is refused. When the remote answers,
# the tag must peel (^{}) to the commit; offline, the script warns and relies on HEAD (a fresh fetch offline fails
# with a clear message and writes nothing). If another run puts the folder in place first, it is accepted when its
# HEAD and files are the pin's, and this run's temporary folder is removed. git never prompts and uses no
# credential helper. The pin is refused (exit 2) unless commit is 40 hex, repo is https:// or file://, tag passes
# git check-ref-format, and both paths are relative without `..` or a `.git` part. git may use only https and file.
scripts/env.sh scripts/motion-catalogue.sh
scripts/env.sh scripts/motion-catalogue.sh --print   # the folder, and nothing else
```

- **Fixtures.** `test/fixtures/motion-catalogue/catalogue.json` and `budget.json` are byte-for-byte copies of the
  pinned files, for the tests only (notice: THIRD_PARTY_NOTICES.md). They are never edited by hand; a wrong label is
  reported upstream. When the fetched folder is present, the tests check the bytes against it.
- **Reader.** `src/motion/catalogue.ts`: `parseMotionCatalogue`, `parseMotionBudget` and `readMotionCatalogue`
  (null when the file is absent; any other read error is a `MotionCatalogueError` naming the path). Strict: kind
  `dostal-motion-catalogue` (and `dostal-motion-budget`), schema 1; every error starts with the file name; a trip
  that is not a rule id names the option and quotes the value; history follows dostal-tools' `validate.mjs`
  (`panelMean` 0 to 10, `pickedBy` a role exactly when `picked`); unknown fields are dropped.
- **Budget-label check.** `motionBudget` (test/ui-motion-guard.test.ts) returns `{ rule, message }` findings whose
  `rule` is a budget.json rule id. `test/motion-catalogue.test.ts` checks that budget.json holds the guard's limits
  and rule ids, and that every rule the guard finds in an option's `use.css` is in its `budget.trips` (trips may
  name more, from the option's spec): `motion.catalogue.label_mismatches` is 0.
- **Bumping the pin.** Change `tag` and `commit`, run `scripts/env.sh scripts/motion-catalogue.sh`, copy the two
  files from the folder it prints into the fixtures (and update the sha256 values in their README and the test),
  update the commit in THIRD_PARTY_NOTICES.md, then run `scripts/env.sh npm test`.

### Motion offer (beta)

`ariadne motion offer` (beta, D24) reads a stored crawl and the pinned catalogue, works out which kinds of motion
the site has, and offers options per kind. It writes `motion-offer.json` (contract Q8) beside each member's
`graph.json` and touches nothing else. It is offline and read only. There is no browser, no network and no
crawl lock, and it writes no preferences.

```sh
# Fetch the pinned public catalogue once (above), then offer options for a run or a crawl set:
scripts/env.sh scripts/motion-catalogue.sh
npx tsx src/cli.ts motion offer runs/<snapshot-id> [--kinds solid-buttons,cards] [--per-kind 5]
```

- **Kinds.** Each kind comes from a named stored field (`Control.role=button`, `Control.groupId`,
  `graph.states`, and so on), or from a `catalogueKind` in `tools-judge.json` when its motion part was checked.
  Each kind gets one status. `detected` kinds are offered. `not-seen` kinds could be detected but are absent
  here. `ask-the-person` kinds are ones the graph cannot show (cards, thumbnails, images, reveals, theme,
  toasts, loading progress and the extra kinds). Not-seen and ask-the-person kinds are listed without options
  unless `--kinds` names them. `--kinds` replaces the offered set; an unknown id exits 2.
- **Ranking.** N options per offered kind (`--per-kind`, 1 to 50, default 10). The order: your own
  `<ARIADNE_HOME>/scenarios/motion/house-defaults.yaml` (the only preselected options), then picks elsewhere
  (catalogue history), then the panel's mean, then liveliness (calm, lively, playful), then catalogue order.
- **Private entries.** When the judge's pinned dostal-tools checkout is there, its motion-transitions entries are
  listed per offered kind by id, name and "spotted here: n" (from `tools-judge.json`). They are listed apart and
  never count toward N. Without the checkout, the offer prints why and offers public options only.
- **Refusals (exit 1, nothing written).** A catalogue that was never fetched (the message names
  `scripts/env.sh scripts/motion-catalogue.sh`), a malformed catalogue or pin
  (`readMotionCataloguePin` makes the script's checks), a malformed `house-defaults.yaml` (named without its
  path), no `graph.json`, or text that would still be secret-shaped after the scrub. An unknown kind or option id
  in `house-defaults.yaml` is a warning, printed escaped, and is skipped.
- **Contracts.** Q8 `motion-offer.json` (`src/motion/offer.ts`) and Q7 `motion-picks.json`
  (`src/motion/picks.ts`, for the offer page), both schema 1 with strict readers that read only a regular file
  under a size cap (no symbolic link, no FIFO). Rules and shapes:
  [docs/motion-offer.md](motion-offer.md).
- **Saving picks.** `ariadne motion picks --json -- <snapshot id>` (beta) is the offer page's save: it reads a JSON
  body from stdin (at most 1 MiB) and writes `motion-picks.json` and, for picks marked "my default", your
  `house-defaults.yaml`. The UI runs it from `POST /api/motion/picks`; the page's demos come from the demo host
  (`ARIADNE_MOTION_DEMO_ORIGIN`). See [docs/motion-offer.md](motion-offer.md#the-offer-page-beta).

### Release diff

```sh
# No browser, no lock. diff.json lands next to each new graph.json; exit 3 on a notable change with --fail-on-notable.
npx tsx src/cli.ts diff --config configs/flayr-signed-out.json --previous <set-id|runs/<snapshot-id>> --md docs/runs/<date>-diff.md
npx tsx src/cli.ts diff --config configs/flayr-signed-out.json runs/<old-id> runs/<new-id>
```

Definitions, the `diff` config key and the per-release ticket runbook: [docs/diff.md](diff.md).

### Charting snapshots

```sh
# The panel shows each screen's masked full-page screenshot (screens/, on by default).
# Uses measures.json when present; otherwise computes the same measures at build time.
npx tsx src/cli.ts chart runs/<desktop-id> runs/<phone-id> --out site/ --config configs/flayr-signed-out.json
# open site/index.html (works from disk), or publish the folder as a static page
```

### Guiding

```sh
# "How do I…" in the terminal, from a URL or a screen signature
npx tsx src/cli.ts guide route --config configs/flayr-signed-out.json runs/<snapshot-id> --goal "see pricing" --from https://flayr.social/
# HTTP API + client script for the help dock and chat (http://127.0.0.1:8790/route?goal=…)
npx tsx src/cli.ts guide serve --config configs/flayr-signed-out.json runs/<desktop-id> runs/<phone-id>
# MCP server (stdio) for agents
npx tsx src/cli.ts guide mcp --config configs/flayr-signed-out.json runs/<snapshot-id>
```

Named goals and aliases are under `guide` in the config; key flows under `measure.flows` are
answered too (see [docs/guide.md](guide.md)).

Key flows, weights, scales and thresholds are under `measure` in the config, and themes under
`contrast` (see [docs/measures.md](measures.md)).

The `measure`, `contrast` and `guide` config keys are not part of `configHash`. They say how a
finished snapshot is read (digest weights and key flows, contrast themes, guide goals and server
settings), not what is crawled. Editing them leaves the `configHash` of a snapshot and of its
crawl set as it was, and a resume after such an edit prints no "config changed" warning.
`measureConfig` (the measure config of `ariadne measure`, a different key) does count.

The `motion` key (motion grading, beta, [D22](decisions.md#d22-motion-grading-beta-2026-12-22-epic-motion-grading))
is left out of `configHash` in the same way, `enabled` and `observeCrawl` included. It is off by
default: `"motion": { "enabled": false, "observeCrawl": false, "maxProbesPerState": 12, "maxStates":
200, "settleCapMs": 3000, "panel": { "keyEnv": "ANTHROPIC_API_KEY", "maxUsd": null, "judges": null,
"command": null } }`. Every key is checked; an unknown one is refused with the known ones named.
`observeCrawl` needs `enabled`. The motion panel runs on your own key and spend limit: `keyEnv` names the
environment variable that holds the key (never the key itself), and `maxUsd` must be set before the
panel runs. `command` is an argv array, run without a shell. Files: `motion.json` and
`motion-edges.json` ([graph-schema.md](graph-schema.md#sibling-artifacts)).

Budget flags override the config for one run: `--max-states`, `--max-depth`, `--time-limit`,
`--per-route-cap` (the first three in bounded and flows mode only). `budget.replayChainLimit` (config only, default 10) caps how many replays are
chained to reach a state without a working entry URL; a bounded crawl never goes below
`maxDepth + 2`, so raising `--max-depth` never makes deep states unreachable (D10). A state's
`depth` is the fewest hops from the start found so far; a priority crawl lowers it when it finds a
shorter way in. `--app-version` sets the version when it cannot be detected (Ariadne reads
`<meta name="app-version">`, a Next.js build id, or the Vercel deployment id).

Each run writes `graph.json` (canonical), `graph.sqlite` (queryable), `checkpoint.json`
(resume state) and one screenshot per state under `screens/`. `runs/` is git-ignored; commit only summaries under `docs/runs/`. The runs root is
`ARIADNE_RUNS` if set, else the config's `outDir` (default `runs`). Run directories are created
0700 and their files 0600. `--resume` takes only a directory inside the runs root.

### The UI (loopback only)

`ui/` is a Next.js app that reads crawl sets and snapshots through `src/read` and writes only by running the
`ariadne` CLI. It listens on 127.0.0.1 and nowhere else, and it has no option to change that
(docs/decisions.md D8).

```sh
scripts/env.sh npm --prefix ui ci              # install exactly what ui/package-lock.json pins
scripts/env.sh npm --prefix ui run build       # production standalone build
scripts/env.sh npx ariadne ui                  # http://127.0.0.1:3200 (--port N to change the port)

scripts/env.sh npm --prefix ui run test:e2e    # Playwright on the standalone build (port 3301, stub CLI)
scripts/env.sh npm --prefix ui run test:bind   # proves every start command binds 127.0.0.1 only
scripts/env.sh npm --prefix ui run test:audit  # npm audit --omit=dev --audit-level=high
```

`ariadne ui` hands the server its roots: `ARIADNE_HOME`, `ARIADNE_RUNS` and `ARIADNE_CURVES_REPO`
(the repo's committed `curves/`, or an absolute path you set). Started any other way, the server
has no repo curves source unless `ARIADNE_CURVES_REPO` is set (docs/decisions.md D7 part 2).
It also sets `ARIADNE_REPO_ROOT`, where the motion demo host (started inside the server by
`ui/instrumentation.ts`) reads `configs/` and its frame assets; started another way, the host looks in
the working directory and the folders above it. The host listens on `127.0.0.1` with an ephemeral port
and publishes `ARIADNE_MOTION_DEMO_ORIGIN` (`http://127.0.0.1:<port>`); the app's CSP gains
`frame-src` for exactly that origin (docs/decisions.md D8).

**Crawl sets list (`/`).** The home page lists every crawl set under `runs/sets/`, newest first:
target, role, mode, created time, the set's badges and an "Open set" link to `/sets/<set-id>`. Each
set has one row per viewport member: viewport name, class and size; crawl status (`pending`,
`running`, `complete`, `interrupted`, `budget-exhausted`); state count; coverage counts (complete,
partial, unexplored); chunks completed; scores status; and "States" and "App overview" links to the
member's States table, `/snapshots/<snapshot-id>/states`, and App overview,
`/snapshots/<snapshot-id>/overview` (both below). Snapshots that belong to no set are listed under
"Other snapshots". Every badge is an icon plus a word:

| Badge | Where | Meaning |
|---|---|---|
| Running | set | An active (queued or running) job's queue file, `ARIADNE_HOME/queue/<job-id>.json`, names this set. It replaces "Unfinished crawl". |
| Unfinished crawl | set | `set.json` says `unfinished` (a member stopped early, or members are pending), or `running` with no active job (the runner died). Resume it with `--resume-set`. |
| Stale scores | set | A member's scores are stale (below), or `scores-set.json` no longer matches the members' `graph.json` or `scores.json`. Re-measure the set. |
| Stale: graph changed | member | `graph.json` changed since `scores.json` was written: re-measure. |
| Stale: measure config changed | member | The flows or presets changed since the measure: re-measure. |
| Stale: measure version changed | member | The leaf-extraction code changed: re-measure. |
| Stale: new leaves available | member | Leaves were added since the measure. The values shown are still valid; the new leaves read "not measured" until a re-measure. |
| Not measured | member, set | A crawled member has no `scores.json`. On the set: no crawled member has one. |
| pending | member | The member's crawl has not started (dashes in its row). |

Coverage per state: unexplored when it was not explored; partial when it was explored but actions
were capped or bounded mode's `maxDepth` stopped it; complete otherwise.

**States table (`/snapshots/<snapshot-id>/states`).** One crawl-set member's states, one row each
(route, linking to the state's page; title; coverage), with a column per raw leaf and a Scores group
(one score per family, then complexity). The context bar holds the member tabs (the set's other
viewports), the scope ("Above the fold" / "Whole page"), the curves selector, Columns and "Group by
route", then the legend. Every choice is a URL parameter (`scope`, `curves`, `cols`, `sort`,
`group`), so a view can be shared.

- **Columns.** The picker lists the leaves under their family (from the leaf registry) with presets
  Overview, Items and Structure (Flows is listed, disabled: its columns are per flow). At most 7
  groups of information show at once: the State group, each family with a visible column, and
  Scores.
- **Sorting.** A column header sorts ascending, then descending; cells with no value (`n/a (not
  counted)`, `failed`, `not measured`) always sort last.
- **"relative" colour.** Until a curves version is selected there are no scores. Each raw value is
  then coloured by its *within-set quantile* for that leaf: its mid-rank among the set's members of
  the same viewport class, at the selected scope, cut into fifths (Q1 lowest … Q5 highest). It is a
  rank inside this crawl set, not a score: the cell carries its Q tag and value, the column header
  says `relative`, and the legend reads "relative (within-set quantile, not a score)". The palette is
  blue square chips. Family and complexity cells read "not yet calibrated".
- **Curves.** The selector lists the curves versions (`ARIADNE_HOME/curves` and the repo's
  `curves/`); with none it shows the single option "none (uncalibrated)". Selecting a version
  grades the same `scores.json` at read time (no re-measure): cells whose leaf the version
  calibrates switch to the score palette (orange round pills with a 0–1 number) and their header
  says `score`; the others stay `relative`. Family and complexity cells show the basic average with
  "k of n leaves" / "k of n families".
- **Badges.** Each row shows its coverage (icon plus word); a stale `scores.json` shows
  "Re-measure needed: <reason>" beside the title, with the old values still shown.

**App overview (`/snapshots/<snapshot-id>/overview`).** One crawl-set member's app-level figures,
read from the `app` block of its `scores.json` (the States table's "App overview" tab opens it). The
tiles show App complexity (a score only once a curves version calibrates an app leaf; until then
"not yet calibrated", with "basic average · k of n families" and one line per family), then one tile
per app leaf with its raw value, unit and range, coverage (icon plus word) and calibration:

- **Compactness** (`connectivity.compactness`, 0–1): how tightly the states are linked to each other.
  1 means every state reaches every other in one step; 0 means no state reaches another.
- **Stratum** (`connectivity.stratum`, 0–1): how linear the structure is. 0 is a structure with no
  order (every state as reachable as any other, as in a fully linked graph); 1 is a strict sequence,
  where states must be visited in one order.
- **Share of states at levels >= k** (`levels.shareAtLevelK`, 0–1, also shown as a percentage):
  the share of reachable states whose shortest path from the start takes at least k steps; k is the
  measure config's `levelsK` (3 by default), named in the label.

Compactness and stratum are Botafogo, Rivlin and Shneiderman's hypertext metrics; docs/measure.md
("Levels" and "Connectivity") has the definitions and the hand-checked examples. On a partial crawl
the figures are provisional: a notice next to the tiles names the complete, partial and unexplored
state counts, and a coverage line under them repeats the counts. "Completeness by feature" lists
each feature of the member's `features.json` with its complete, partial and unexplored state counts
(`app.completenessByFeature`) and the ratio complete / all, lowest ratio first; a feature id with no
`features.json` entry shows its id and "unnamed feature". "Per viewport" turns the counts into one
column group per member of the crawl set, from the set's `scores-set.json`. A snapshot with no
feature inventory shows "No feature inventory for this snapshot." (run `ariadne features
<run-dir>`, then measure again); its app figures still show. URL parameters: `curves` and
`per=viewport`.

**Features (`/sets/<set-id>/features?member=<viewport>`).** The "Features" tab of a crawl set. For
one member (the member tabs switch it; the first crawled member by default) it lists every feature
of that member's `features.json`: name, route prefix, nav label, state count, coverage counts
(complete, partial, unexplored) and the ratio complete / all as a percentage, with "unassigned
states: n" for states no feature holds. The table sorts by state count or by ratio (most first, then
least first; ties by feature id); the sort is the URL parameter `sort` (`states:desc`, `ratio:asc`,
…). Counts and ratios are plain text, never coloured. The Flows column shows each declared flow's
walkthrough from the member's `walkthroughs.json`, by its flow id, with a badge:

| Badge | Meaning |
|---|---|
| Reached (check) | The walk reached the flow's goal state; the flow id links to that state's page. |
| Not found (x) | The walk ended without reaching it: "explored n states", plus "fallback used" when it widened to the feature's whole route prefix. |
| Pending (ellipsis) | The flow has not been walked yet (an interrupted crawl). |

A walkthrough sits on its feature's row when its `featureId` is one of the member's features; every
other one (usually not-found flows, whose `featureId` is null) is listed under "Flows not tied to a
feature", so no declared flow is hidden. The inputs come from the CLI: every crawl writes
`features.json` when it ends, and `ariadne features <run-dir>` derives it again; only `--mode flows`
and `--mode full --flows-first` crawls write `walkthroughs.json`. Without them the view says "No
feature inventory yet: run `ariadne features <run-dir>`" or "No walkthroughs: crawl with `--mode
flows`"; a `features.json` from another version reads "Re-derive needed". The view only reads.

**Priorities editor (`/targets/<target>/priorities`).** Each crawl set on the home page links its
target's "Priorities". The page lists the priority rules of the target's uncommitted overlay
(`ARIADNE_HOME/targets/<target>/overlay.json`, the same file `ariadne priorities` edits; see "Live
priorities" above) in overlay order: match type (route or feature), pattern or feature id, weight,
source (`cli` or `ui`) and the time it was set. A weight's sign is text and an icon ("+10" with an up
triangle, "−5" with a down one), never colour: this view uses neither the relative nor the score
palette. "Add a rule" takes a route pattern (1–200 characters, at most 8 `*`, no regex) or a feature
id, and a weight between −1000 and 1000; "Edit weight" changes a rule in place; "Remove" asks in the
row first. Every change runs `ariadne priorities set|rm --target=<target> … --source=ui --json`
(one `--name=value` token per option, `--` before a rule id; an argument array, no shell), so the UI
never writes the overlay or any tracked file itself, and the CLI's overlay lock keeps two saves from
losing an update. A running crawl picks a change up at its next checkpoint. Baseline rules in
`configs/<target>.priorities.json` are not shown here (the read library has no read for them). A
refused value shows its field error; a CLI failure shows the designed title and message for its
code, never the CLI's own text. A target that no crawl set names and that has no overlay is the 404 page.

**App graph (`/graph/<snapshot-id>`).** One snapshot drawn as a graph (the "Graph" snapshot tab next
to States and App overview). Each state is a node inside one box per route; the title reads "n
states, m edges". Every traversable edge is drawn, the same rule the Levels and Connectivity leaves
use (`isTraversable` in `src/measure/graph.ts`: a target state and a note of none,
`inferred-from-href` or `new-tab`): edges the crawler performed are solid, and inferred edges (a link
to a known state that was seen but not clicked) are dashed. "Show inferred edges" (off by default
since the pass 2 redesign: the page opens on performed edges, with the hub ringed) shows and hides the
dashed ones. Blocked (risky, robots, excluded), `budget:*` and `left-app` edges
have no target state and are never drawn; the selected state's details panel lists them with their
risk kind or note. Node shape marks the start state (diamond) and dead ends (octagon, the
`connectivity.deadEnd` rule); the border marks coverage (solid complete, dashed partial, dotted
unexplored), with a legend for each. Selecting a state, on the canvas or in the list, dims everything
outside its 1-hop neighbourhood (or 2 hops) over all traversable edges, inferred ones included even
while hidden; Escape clears it. The canvas is not required: the state list beside it is searchable by
route or title, Enter selects (the first match from the search field), arrow keys move through it, and
the details panel's "Open state" goes to State detail. The layout is elkjs ("layered", top-down) in a
Web Worker; the list works while it runs. Past 1,000 states or 4,000 edges, or when the layout takes
longer than 60 s, the canvas is not drawn and the list and details panel still work.
`docs/runs/2026-11-23-flayr-graph-view.md` has the timing on a flayr member.

*Colour by and filters.* "Colour by" fills the nodes by any state-level raw leaf (grouped by family),
with the scope ("Above the fold" / "Whole page") and the curves selector as on the States table. Before
calibration a leaf is coloured **relative**: its within-set quantile at the snapshot's viewport class and
scope, in the blue relative palette, with the legend "relative (within-set quantile, not a score)". The
family and complexity options read "not yet calibrated" and stay disabled until a curves version is
selected; then they, and any calibrated leaf, use the orange **score** palette with the "score (basic
average)" legend, while a leaf the curves do not anchor stays relative. A state with no value (n/a,
failed, not measured, or a family with no score) keeps the neutral fill with a dotted outline, listed as
"no value" in the legend. The value is always printed too: in the node label, the state list and the
details panel. Whole-scope leaves (Levels, Connectivity) ignore the scope toggle. The filters (coverage;
route prefix; leaf quantile band: all, top 25 %, top 10 %) hide the states they drop and their edges, on
the canvas and in the list alike, and the bar reads "showing k of n"; the band needs a leaf colour. Every
choice is a URL parameter (`color`, `scope`, `curves`, `cov`, `prefix`, `band`), checked against a fixed
list (the prefixes are the graph's own) and never echoed. Recolouring and filtering restyle the canvas in
place: the layout never runs again.

**State detail (`/snapshots/<snapshot-id>/states/<state-id>`).** Each route in the states index opens
one state: its facts (route, title, URL, headings, dialogs, selected tabs, discovery depth, page
height, control counts by kind, coverage, landmarks and step markers when collected, the fold, and
the target URLs of its edges) and its full-page screenshot with the control boxes drawn on it. A
state with no screenshot shows "No screenshot for this state."; its facts and items list still
render. The image is served by `GET /api/screenshot/<snapshot-id>/<state-id>`, which checks both ids
and reads the file only through the read library (`screenshotPath()`, then the descriptor-checked
reader): anything odd, `../` included, is a 404, and a non-loopback Host is a 403.

The overlay (`ScreenshotOverlay`) never uses colour alone. Every outline is one ink colour with a
white halo, and the outline style carries the kind:

| Kind | Outline | Which controls |
|---|---|---|
| link | solid | role `link` |
| action | dashed | everything else |
| input | dotted | roles textbox, searchbox, combobox, checkbox, radio, switch, slider, spinbutton, listbox, or tags select, textarea, input |
| risky | double, with a 45° hatched fill | a `risk` is set: mapped, never pressed |

Hidden controls are not drawn; they are listed and marked "hidden". Every box is a button, in reading
order (top, then left), named by its label (for example `action: button "Start free trial"`); Enter or
Space selects it and marks its row in the items list beside the image, and activating a row's button
focuses and selects its box. "Skip to items list" jumps past the boxes. "Fit width" and "100 %" zoom
the image; boxes are placed as fractions of the screenshot's size, so they stay aligned at both.

**Viewport switcher.** At the top of State detail's right column, "Same route in other viewports"
lists every member of the state's crawl set in set order and jumps to the state with the same route
there. *Same route* means the same route, the same open dialogs and the same selected tabs (each list
sorted, so their order does not matter): the key in `src/measure/same-route.ts`, which `ariadne
measure` also writes to `scores-set.json`. It is not "the same state": a route can render differently
per viewport (a mobile hamburger menu), so the switcher never says "same state". Its entries:

| Entry | Shows |
|---|---|
| This member | "desktop 1440×900 · this view" (marked current, not a link) |
| One match | one link named by the viewport and its size, opening that member's state |
| No match | "no same-route state in mobile" (text and icon, no link) |
| Several matches | a button "tablet 768×1024 · 2 same-route states" opening a list of links: title, dialogs or tabs, and the first 8 characters of the state id. Enter or Space opens it, the arrow keys move through it, Escape closes it. |
| Pending member | "mobile: not crawled" |
| Unreadable member | "tablet: could not read its snapshot" (its graph is corrupt, from another set, or reached through a symlink; the other entries still show) |
| Error | "Could not work out same-route states" with Retry, in place of the entries, when the set or the current snapshot cannot be worked out for another reason; the rest of the page is unaffected |

A snapshot that belongs to no crawl set shows no switcher. The read library answers from
`scores-set.json` when its member hashes match the current `graph.json` files, and otherwise works
the index out from the member graphs, so the switcher works before a set is measured.

**Viewport compare (`/sets/<set-id>/compare?snapshot=<snapshot-id>&state=<state-id>`).** "Compare
viewports", on a States table row and in State detail's title row (for a member of a crawl set),
shows the same route side by side at every member of the set: one column per member in set order,
headed by its viewport name and size (the one you came from is tagged "from here"), with the state's
screenshot cropped to the fold (a link to its State detail) and one row per chosen leaf, then the
family and complexity rows. Each column is one of the viewport switcher's entries, so a member with no
same-route state reads "no same-route state in mobile" with dashes for values, a pending member reads
"mobile: not crawled", and a member with several same-route states shows the switcher's chooser:
picking one fills the column and adds `pick.<snapshot-id>=<state-id>` to the URL, so the view can be
shared. Scope, curves and the column picker (with its presets and the limit of 7 groups) work as on
the States table and travel in the URL (`scope`, `curves`, `cols`). *Same route, not same state*: the
columns share a route, open dialogs and selected tabs, but a route can render differently per
viewport, so the view never calls them the same state and never subtracts one column from another.
Relative colour is computed within each column's own viewport class (the legend reads "relative
within each viewport"), so a Q4 in desktop and a Q4 in mobile rank their own classes; calibrated
leaves show the score pill of the selected curves. An unknown set, a snapshot outside it, or a state
not in it is a 404.

**Flows table (`/sets/<set-id>/flows`).** The crawl set page's "Flows" tab lists every flow the set
was measured with: one row per flow (its name, which opens Flow detail, its id and a kind tag:
`config`, `accepted suggestion`, `joined` or `auto`), then one column group per member (status, then
the chosen `path.*` leaves with their units), then Scores (the Path cost family and complexity, per
member). Auto flows (`auto:<state id>`, one per reachable state) are off by default: "Include auto
flows (n)" adds them. "Group by kind", the curves selector, sorting by any column and the column
picker (preset "Flows": status, steps, clicks, typing, A seconds and Scores) are URL parameters, so a
view can be shared. Raw cells are coloured by their quantile within the set for that leaf, among
every flow of the members of the same viewport class ("relative within each viewport"); only the
leaves the selected curves anchor switch to the score pill. A flow with no path at a member reads
"not found" across that member's group, with the reason measure recorded. A member whose whole flows
pass failed shows "Flows not measured" with the kind of failure (never the raw message); an
unmeasured member shows the `ariadne measure` command. At most 100 rows render per page; with more
than five members, member tabs replace the side-by-side groups. An optional "B seconds (relative)"
column (the picker's Path group, off by default) shows engine B's total per member, coloured by its
rank within each viewport like the raw cells; it is not a leaf, so it never gets a score.

**Flow detail (`/sets/<set-id>/flows/<flow-id>`).** One flow at one member (the member tabs say where
it was not found): the total in relative/predicted seconds, the step, click and typing counts, then
one row per step with a thumbnail of its from-state (the pressed control outlined), the action in
words, then engine A's and engine B's operators and subtotals side by side, aligned by step. Three
tiles give engine A's total, engine B's total and the difference (B − A with its sign, B / A), on the
same path. Engine B is a check on engine A's constants (Cogulator's operator times, no pointing
geometry, A's scroll counts and choice time), not a second model, and the page says so. Every seconds
figure reads `relative/predicted (<engine> <version>, <preset>)`, for example `relative/predicted (A
klm@1, mouse@1)` and `relative/predicted (B cogulator@e1fd3ff, mouse@1)`; scores written before
engine B, or a flow engine B failed on, read "engine B not measured". See
[docs/flows.md](flows.md#reading-flows-in-the-ui).

**Suggestions (`/sets/<set-id>/suggestions`).** The crawl set's "Suggestions" tab lists the flow
suggestions the crawler wrote (`loadSuggestions`), each once with the viewports that found it, in three
sections. **New**: ranked by score, then first seen (`firstSeenAt`), then id, grouped under a feature heading that links to the
Features view, the first 25 then "Show all (n)"; each card shows the name, the score as a number,
"from … → to …" in words, up to five evidence lines (rule, detail, a link to the evidence state) and
an optional Priority (−100 to 100), **Accept** and **Reject**. **Accepted**: the name, its flow id
(`sugg-<first 8 hex>`, linking to Flow detail) and its priority. **Rejected** (collapsed): the name,
the first evidence line, the rejection time and "Accept instead". Accept, Reject and Accept instead
run `ariadne flows accept|reject --set=<set-id> [--priority=<n>] --json -- <suggestion-id>` through
the guarded `POST /api/flows` (no job: the overlay write is quick), and the page re-reads; a failed
write shows its designed text in the card, never the CLI's output. No colour scale is used here.
`flows export` and `flows rename` are never offered: exporting accepted flows into
`configs/<target>.measure.json` stays a CLI step a person runs and reviews (docs/flows.md, Accept loop).

The dashed **fold line** sits at the snapshot's viewport height (`Snapshot.viewport.height`), the
pinned fold rule that measure uses; the collector's `visibility: 'folded'` flag is never read. "Jump
to fold" scrolls to it. Layers are plain data (`ui/lib/overlay-layers.ts`): a new layer (Epic 2's
accessibility and contrast overlays) is `{ id, name, legend, items: { box, kind, label }[] }` and
gets its own legend, box tags and list section with no change to the component.

**Metric tree.** The last panel of State detail's right column shows how the state's complexity is
built, for the scope and curves version chosen in the panel (the `scope` and `curves` URL parameters,
shared with the States table: a States table row link and the viewport switcher's links carry them,
so opening a state keeps the version and scope you were looking at): complexity, then one row per family (a button
that opens and closes its leaves; open by default when there are four families or fewer), then each
family's leaves with the raw value and unit, a scope tag (`fold`, `page`, or `whole` for a leaf that
covers the whole page and so shows under both scopes), coverage for structural leaves, the anchor
from the curves version ("log-normal · simple 8 · typical 25"), and the score. Every number comes from
`loadScores`; the UI computes none of them. The words mean:

| Shown | Meaning |
|---|---|
| `uncalibrated` | The leaf has no anchor in the selected curves version (or no version is selected), so it has no score. It is left out of its family's average; once a version is selected it is also tagged `excluded` and listed under the family. |
| `not yet calibrated` | A family (or complexity) has no score because none of its leaves is calibrated. |
| `failed leaf` | A leaf of the family failed during measure, so the family has no score. The leaf reads `failed` with "This leaf could not be measured. Re-measure; if it repeats, check the job log." (the raw error is never shown). |
| `n/a (not counted)` | The leaf does not apply to this state and is not counted. |
| `not averaged` | An informational leaf (`levels.discoveryDepth`): shown, never averaged. |
| `basic average` | A family score is the plain mean of its calibrated leaves; complexity is the plain mean of the families that have a score. |
| `k of n leaves` / `k of n families` | How many leaves (families) went into that mean out of those that apply; the families left out are named with their reason. |

A snapshot with no `scores.json` shows "Not measured yet" and the `ariadne measure` command; an
unreadable curves version shows the values uncalibrated with a notice.

Long actions run as jobs under `ARIADNE_HOME/jobs/` (docs/graph-schema.md, "Jobs registry"). The
UI polls them at `/jobs/<id>`. From the shell:

```sh
scripts/env.sh npx ariadne jobs list [--active] [--json]   # also marks crashed jobs failed
scripts/env.sh npx ariadne jobs cancel [--json] -- <id>
scripts/env.sh npx ariadne measure [--json] --background -- <run-dir|crawl-set>   # prints the job id at once
```

**The run queue.** Long crawls run as queued chunks, one at a time, by one worker. A job is one crawl
set; each worker cycle runs one member (desktop, then tablet, then mobile, skipping finished ones) for
one `--session-limit` session, then the job goes to the back of the queue, so several jobs take turns.
The worker takes the crawl lock once per cycle and releases it between cycles, so a manual crawl can
run in between; measure never waits for it.

```sh
# enqueue (prints the job id; --set <setId> continues an existing set instead of creating a new one)
scripts/env.sh npx ariadne queue add --config configs/flayr-signed-out.json --viewports desktop,tablet,mobile \
  --mode full --session-limit 1800 [--chunk-states N] [--total-states N] [--repeat until-empty|once] [--max-chunks N] [--json]
scripts/env.sh npx ariadne queue list [--json]
scripts/env.sh npx ariadne queue rm [--json] -- <job id>        # not while it runs; cancel it first
scripts/env.sh npx ariadne queue run --watch                    # the one worker (dragon); Ctrl-C/SIGTERM stops it resumably
scripts/env.sh npx ariadne jobs cancel -- <job id>              # stops the running chunk at its next safe point
```

`queue run` without `--watch` returns when the queue is empty. A job whose member cannot start
(robots.txt disallows it or asks for a Crawl-delay over the cap, a blocked redirect) fails instead of
repeating, at once (`invalid-config`, also when the version probe before the chunk is the first to be
refused), and one that makes no progress three cycles in a row although the host load allowed it (it
backs off 60 s, then 120 s, between them) fails too: raise `--session-limit`. A busy host never fails a
job: the worker waits for the load before each cycle and backs off (up to 10 minutes) after a session
spent waiting; only 24 hours in a row of that without progress fails it ("no progress under sustained
load"). An unreadable `<lock>.takeover` file (`ARIADNE_HOME/crawl.lock.takeover`, or
`ARIADNE_HOME/queue/worker.lock.takeover`) refuses every crawl (or worker) until it is deleted by hand. A second worker is refused
(`lock-held`). A job created with `--source ui` must have `--max-chunks`, which counts the cycles that
ran a chunk: a cycle that only waited (for the app's version, to sign in again, for the host load) does
not use one up. `queue list` shows what a queued job waits for and since when (`waiting for the app
version of member desktop since <time>, next try at <time>`), and the chunks it has run when some
cycles only waited (`chunks N`). The crawl config's
`queue.minFreeBytes` (default 10 GiB) stops the worker, resumably, when the runs root's disk runs low,
and `queue.appVersionChange` (`warn` or `refuse`) decides what happens when the app's version changes
between two chunks of one member, or during a chunk: the crawler re-reads the version on every page it
records from, on the start page every 10 states not confirmed by their own page and at session end.
With `refuse` a change ends the session before anything of the new build is recorded and the job
fails `stale-graph`; with `warn` the snapshot records where it happened (`snapshot.appVersionChanges`,
docs/graph-schema.md). Before each chunk the worker reads the start page's version (loaded as the crawler
loads it: to `domcontentloaded`, then a `load` wait that may fail). When it cannot be read (the site is
down, a deploy window, a start page that never answers) and the chunk needs it (under `refuse` once a
previous chunk recorded a version, and on a member's first chunk in either mode), no chunk runs: the job
waits 60 s, doubled each time up to 10 minutes, with one line per wait in its log and `waitingFor` /
`backoff.notBefore` in its status, and fails (`app-unreachable`, "start page unreadable: ...") only after
`queue.appVersionUnknownLimitSec` (default 14400: 4 hours) of it in a row. A sign-in before the chunk
that fails for another reason than a refusal waits and fails the same way (`sign-in-failed`;
docs/auth.md). So under `refuse` a site that is
down holds the job rather than failing it. A reading that works resets the count; a cancel ends the wait. `jobs list` shows the version each member's last chunk saw. One page that
times out (its load, or its screenshot) costs that state or edge, recorded in
`stats.pageTimeoutLog`, never the chunk: the crawl goes on in a fresh page, a state it could not
reach stays queued for up to 3 attempts, spaced 3 other states apart (then `stats.givenUpStates`).
At 5 page timeouts in a row the crawler loads the start page once, in a fresh page. If it loads, the
app is up and only a part of it hangs: the session goes on and the attempt counts, so a state in a
hanging section is given up after 3 attempts and the rest of the app is crawled. If it does not load,
the session ends (the job then fails `internal`, "page timeouts: 5 in a row") and the attempts charged
during those 5 are refunded. An attempt counts only once a page has loaded after it, and only those
are saved in the checkpoint, so an outage never gives a state up. Known limit: a
timeout on the start page in a member's first session is still an error (the job fails `internal`;
re-add the set). A page that reloads itself under the crawler (an app that reloads its pages onto a
new build) no longer fails the chunk either: it is recorded in `stats.pageReloadLog`, not as a
timeout, the state is reached again in a fresh page and the action tried again (2 more times, then the
state stays queued like one lost to a timeout), and the start page's version is read at once, with
`queue.appVersionChange` applied. An action performed again after such a reload or after a version
check, or replayed to reach a state, is judged on the page as it is then: a control that is risky
there, or that only shares the recorded one's place, is not pressed (docs/graph-schema.md). A manual `crawl --resume` compares the start page with the version the snapshot last
recorded on, and under `refuse` exits 1.

**Measure from the UI.** The States table has a **Measure** button ("Re-measure" when scores exist)
beside the stale badge, and the crawl set page a **Measure set** / **Re-measure set** button. It
POSTs `/api/measure` (same-origin JSON only), which checks the id against the listed snapshots and
crawl sets and spawns `ariadne measure --background --json -- <id>` (an argv array, no shell). The
job's progress shows inline under the button (queued, running "n of total states", cancel, done or
the designed error); on done the page refreshes and the stale badge clears. Measure never takes the
crawl lock, so it runs while a crawl is going. One measure job runs per snapshot or set, and two at
most at once; a second press is answered "Already running". The job's log is
`ARIADNE_HOME/jobs/<id>.log` (0600, at most 1 MiB); the UI never shows it or any CLI message.

**Crawl progress (`/progress`).** The "Progress" tab shows the run queue:

- **Running now.** The running chunk's job (kind, phase, member viewport, cycle, a progress bar with
  "n states explored · frontier m", Cancel), and the running member's live facts read from its
  `checkpoint.json` (phase, states explored, states, frontier size, coverage counts). `graph.json`
  lags a resumed crawl, so live counts never come from it.
- **Members.** For the running job's set: chunks completed per member (the checkpoint's
  `chunk.completed`, exactly as the crawl sets list shows it; the UI never counts chunks), states,
  coverage counts and crawl status.
- **Queue · first in, first out**, with Cancel per queued job, then **Recent** finished, failed and
  cancelled jobs, each failed one with its code's title.
- **Start or resume.** Pick a crawl set, then "Resume this set" (a full-mode set that is not
  complete) or "Start a new set from this set's config", a session limit (60–14400 s, default 900)
  and "Stop after n chunks" (1–100, default 20), then "Add to queue". The crawl set page's
  **Resume crawl** opens this form with the set chosen, and a crashed crawl job's page offers
  **Resume**.

"Add to queue" POSTs `/api/queue` (same-origin JSON: `action`, `setId`, `sessionLimitSec`,
`maxChunks` and nothing else). The server checks the set against the listed crawl sets and spawns,
as an argv array with no shell and with ids only:

```sh
ariadne queue add --set=<set-id> --mode=full --session-limit=<n> --repeat=until-empty \
  --max-chunks=<n> --source=ui --json                                            # Resume
ariadne queue add --from-set=<set-id> --mode=full --session-limit=<n> --repeat=until-empty \
  --max-chunks=<n> --source=ui --json                                            # Start a new set
```

A UI caller (`--source=ui` or `ARIADNE_CALLER=ui`) names sets by id only: `--set` takes the config
the set's `set.json` names, `--from-set` takes its config and viewports for a new set, and `--config`,
`--measure-config`, `--priorities`, `--viewport` and `--viewports` are refused (exit 2). At the CLI,
`queue add --from-set <set-id>` works the same way for anyone.
A UI job always stops after at most 100 chunks. A set that already has a queued or running job, or a
queue holding 10 queued jobs, is answered "Already running" (with a link to that set's job) or "Queue
full", and nothing is added; if another add holds the queue too long the answer is "Queue busy, try
again". The route checks
this first, and `queue add --source=ui` checks it again under `ARIADNE_HOME/queue/add.lock`, so two
requests at once never both add a job. A running job with no heartbeat for over 2 minutes reads "Not
responding" and is checked every 10 s until `ariadne jobs list` or the worker marks it crashed. A
member checkpoint over 64 MiB is not read by the page (its live counts then come from the job). The page follows
the job with the same polling and states as Measure, and re-renders its lists once a second while
anything is queued or running.

**The worker must be running.** Queued jobs run only when the one worker runs, started by hand on
dragon: `scripts/env.sh npx ariadne queue run --watch`. The UI never starts or stops it; with jobs
queued and nothing running the page says so.

### Configs, not constants

Everything target-specific is in a JSON config (`configs/*.json`), merged over the defaults in
`src/config.ts`: start URL, role (`storageState` for a signed-in test user), budgets, politeness,
safety patterns, routes to skip, typing rules (which text fields to fill, and with what), and
signature tuning (`ignoreQueryParams`, `ignoreSelectors` for carousels or tickers,
`similarityThreshold`), `screenshots`, and the flow suggester (`suggest: { enabled, betweennessEvery }`). Viewports default to desktop 1280x800 and phone 390x844 (touch, mobile).
`target`, the role name and viewport names become part of file paths, so each must match
`^[a-z0-9][a-z0-9-]{0,63}$`.

**Measure and priorities configs.** Next to a crawl config, `configs/<target>.measure.json` declares
the target's flows (each a required, unique slug `id`, a `name`, an optional `from`, a `to` and
optional `via` state matchers), engine `presets`, `presetFor` (a preset for each of `desktop`,
`tablet`, `mobile`, `custom`) and `levelsK` (an integer >= 1), with `"measureConfigVersion": 1` and
the same `target`. `configs/<target>.priorities.json` (`"prioritiesVersion": 1`) lists
`{ "match": { "route": <pattern> } | { "feature": <feature id> }, "weight": <number, |w| <= 1e6> }` rules;
a weight may be negative (a matching route rule adds its weight to a state's crawl priority, a `feature`
rule to every state in that feature, by the live nav map of the crawl). Patterns are exact strings, globs with up to 8 `*`, or `{ "re": ..., "flags"?: ... }`
regexes (tracked files only). The rules are in [docs/flows.md](flows.md); an invalid file is a
config error naming the field. A loaded measure config is part of `configHash`.

**Flow resolution.** `resolveFlows` (`src/measure/flows.ts`) turns every flow into one path: an
`auto:<stateId>` flow to each state, the declared config flows, and joined flows that span two crawl
sets at a declared role switch. Paths use traversable edges only and are chosen by an approximate,
engine-independent step cost; a flow that cannot be resolved is `not-found` with the reason. See
[docs/flows.md](flows.md#flow-resolution). `ariadne measure` writes each flow to `scores.json` with its timings and
path-cost leaves ([docs/measure.md](measure.md#flows)).

**Screenshots.** Every new state gets one full-page image in `runs/<snapshot-id>/screens/`, taken at
the moment its controls were recorded, so boxes map onto the image (lossless WebP; PNG for pages
taller than 16,383 px). The setting is `screenshots: { enabled, maskSelectors, maxHeightPx }`, by
default `{ "enabled": true, "maskSelectors": [], "maxHeightPx": 32000 }`; a bare `true` or `false`
sets only `enabled`. Password, one-time-code and card fields, and every field the crawler typed
into, are always painted over (solid `#FF00FF`), in iframes and open shadow roots too. A field like
that inside a closed shadow root cannot be painted over, so such a state gets no image at all.
`maskSelectors` adds CSS selectors to mask, and `signature.ignoreSelectors` regions are masked as
well. Both must be plain CSS: Playwright selector syntax (`>>`, `text=`, `xpath=`, `//…`) is a
config error, and an `ignoreSelectors` entry the browser cannot parse stops the crawl before its
first request. Unknown keys under `screenshots` are a config error. If a mask cannot be applied, or
a frame, a document or a masked element changes while the shot is taken, the state gets no image at
all. A state on a route in `excludeRoutes`, or showing one in any frame, is never shot. Pages taller
than `maxHeightPx` are clipped; the cap cannot be turned off.

### Safety and politeness (enforced in code)

The host-load guard defaults to 90% of the CPU cores available to Node
(`availableParallelism() * 0.9`). `politeness.maxLoadAvg` is an absolute 1-minute
load-average ceiling; explicit values override the default. Each busy-host wait
checks every `politeness.loadWaitSec` seconds (default 60) and fails after
`politeness.maxLoadWaitSec` seconds (default 120), without starting the guarded
work. A caller's cancellation or session limit may stop it sooner.

To skip the guard, pass `--max-load 0` to `crawl`, or add `"politeness": { "maxLoadAvg": 0 }` to your
crawl config. `--max-load <n>` sets any other ceiling for one crawl.
`npm run demo` already does this so host load cannot stall the demo. Action delays
and the other safety rules still apply. Windows reports zero load average, so
this guard does not detect busy Windows hosts.

The resolved load ceiling is part of the crawl config hash. To resume an older
crawl that used the previous default, explicitly set `politeness.maxLoadAvg` to
`30`; the new default wait cap does not change hashes for explicit ceilings.

- Risky controls are mapped but never pressed: destructive or action verbs on buttons (publish,
  pay, delete, invite, send, post, …), form submits, sign-out, downloads, and links or auth that
  leave the app. They appear as edges with `activated: false`.
- Every non-GET/HEAD/OPTIONS request is aborted, and so are third-party analytics and ad pixels.
  Typing never presses Enter.
- No request a page can make gets around that net (D3). What Playwright's `context.route` never
  sees is closed separately: WebSockets never connect (page frames are closed by a WebSocket route,
  everything else, workers included, is sent to a local listener that drops it); https goes through
  a local tunnel that pipes bytes unread, which leaves WebTransport (QUIC) unable to connect from any
  page or worker (the tunnel takes only a per-crawl secret, only ports 443 and the crawl origins',
  and no loopback or private address except the crawl origin itself); a browser-wide CDP session
  applies the same request rule to every
  request of every target, which catches beacons and keepalive fetches sent while a page unloads,
  SharedWorker requests and redirect hops of sub-resources; and a script in every frame turns
  SharedWorker into an inert stub, drops beacons the mutating block would refuse, removes
  `fetchLater`, `RTCPeerConnection` and `WebTransport`, and neutralises speculation rules (prefetch
  and prerender, including scripts retyped later and rules in open shadow roots at any depth) before the
  browser reads them. `Speculation-Rules`, `Reporting-Endpoints`, `Report-To` and `NEL` headers are
  stripped and prerendering is disallowed. Each block counts in `stats.blockedRequests` (not the
  worker WebSockets the local listener drops, which any local process could fake). The known
  residual: a rule set the parser puts in a declarative shadow root the guard cannot reach in time
  (a closed one, or an open one built to slip past the observer) can still cause a GET prefetch.
- robots.txt is honoured for every target (RFC 9309, D11): fetched once per allowed origin before
  the first page, matched on path plus query for the first token of `userAgentSuffix`
  (`Ariadne-crawler`), else `*`. A disallowed link, an aborted navigation, a redirect chain and a
  soft navigation (pushState) into a disallowed URL are recorded as `robots` blocked edges, never
  visited. A 429, 5xx or unreachable robots.txt disallows everything (the crawl stops with zero
  states and the CLI exits 1); another 4xx allows everything; `Crawl-delay` only raises the action
  delay, and one above 60 s stops the crawl. For our own targets
  only, `safety.respectRobots: false` with a required `safety.robotsOptOutReason` skips robots.txt;
  the snapshot records the opt-out and its reason (`Snapshot.robots`).
- One crawl per machine (the lock is `ARIADNE_HOME/crawl.lock`; without `ARIADNE_HOME` it is
  `~/.ariadne/crawl.lock`, and `ARIADNE_LOCK` overrides both), one browser, a pause of at least
  250 ms before each action and each navigation (flayr: 1 s), and a pause while the 1-minute load
  average is above `maxLoadAvg` (30 on dragon).
- Signed-in crawls use our own test accounts only: Clerk development-instance `+clerk_test` users,
  signed in by `ariadne auth` (the app's key must be `pk_test_`, the origin allow-listed, the address a
  test address; checked before anything is typed), never a production sign-in or a real person's
  login. The session is 0600 under `$ARIADNE_HOME/auth/`; the queue renews it before a chunk when it
  is old; a page that is signed out, in a forbidden organization or on another Clerk instance stops
  the session. A signed-in role keeps `blockMutatingRequests`. See [docs/auth.md](auth.md) (D16).
- A pinned crawl loads one immutable preview deployment recorded by `ariadne pin record`
  (`$ARIADNE_HOME/pins/`); the config names the pin, never a URL, and refuses an app-version change.
  See [docs/pinned-crawls.md](pinned-crawls.md) (D17).

## URL shortcut

`ariadne crawl http://localhost:3000` needs no config file. It uses a hostname-derived target,
signed-out role and all normal safety/budget defaults, ensures Chromium is installed, and writes
a static chart after the crawl. It prints the generated private config and chart paths beneath
`ARIADNE_HOME/configs/`; snapshots remain under `ARIADNE_RUNS` or `./runs`.
Budget, viewport, mode and inline priority flags work as usual. A URL cannot be combined with
`--config`, external measure/priorities files, or resume options. For those, use the printed
config path with the existing config-based commands. Config-based crawls keep their current
behaviour: browser installation and chart generation remain separate steps.

On Linux, install Chromium's system libraries first (the package smoke Dockerfile demonstrates
this). The shortcut downloads browser binaries only; it does not invoke sudo or install OS packages. When the
browser cannot start because a library is missing, it stops before the crawl and prints the install command.
