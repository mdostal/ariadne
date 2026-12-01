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

## D3. Safety is a classification, not a hope

Before acting, every control is classified (`src/safety.ts`): session, download, outbound link,
outbound auth, destructive name, form submit, or action verb on a button. Classified controls are
recorded as blocked edges (`activated: false`) and never pressed. A second net sits in the
network layer: every non-GET/HEAD/OPTIONS request is aborted (`blockMutatingRequests`), as are
third-party analytics and ad pixels. Typing never presses Enter. Native dialogs are dismissed,
downloads are refused, and service workers are blocked. When in doubt, the rules block: a missed
edge is cheap, while a real post or payment is not.

## D4. Politeness is enforced in code

There is one crawl per machine (a lock file, `~/.ariadne/crawl.lock`) and one browser and page per
crawl. A delay of at least 250 ms between actions is enforced by validation (flayr uses 1000 ms).
The crawler pauses while the host's 1-minute load average is above `maxLoadAvg` (30 on dragon);
pause time does not count against the time budget. `--session-limit` lets a long crawl run as
several short, resumable invocations.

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

## D7. Measures and the contrast pass (2026-11-24, PANT-1388)

- **Measure is a pure function of a snapshot.** `measure(graph, config, contrast?)` needs no
  browser, so weights and thresholds can be retuned and rerun on old snapshots in milliseconds.
  The crawl now records the three facts it can only get from the live page: `wordCount`,
  `sectionCount`, and `required` on fields. Snapshots without them still measure: words are
  estimated from `textLength`, and sections are left out of the score.
- **Contrast is a separate pass, not part of the crawl.** Each state costs a fresh load, a replay and an axe run per
  theme, and themes need their own browser context (the init script and `colorScheme` are fixed
  per context). Keeping it out of the crawl keeps the crawl fast and lets contrast run, resume and
  be capped (`contrast.maxStates`) on its own. It reaches states only by replaying actions the
  crawler already performed safely, with the same request guards. It refuses to report a pass
  unless the page matches the recorded state and the theme class is really on `<html>`.
- **flayr themes from the source, not the browser.** flayr uses next-themes with
  `enableSystem={false}`, `defaultTheme="flare"` and storage key `theme`
  (`apps/dashboard/src/app/layout.tsx`, `providers/theme.tsx`). Emulating `prefers-color-scheme`
  alone would audit dark twice. So the config writes `localStorage.theme` (twilight for light,
  flare for dark) in an init script, as D0 planned.
- **WCAG 2 decides and APCA informs.** Failures are axe's WCAG 2 AA verdicts. Each failing
  element also gets its APCA Lc from colorjs.io (not apca-w3, per D0), so the WCAG 3 picture is
  there when it is wanted.
- **Score: squashed, weighted mean over present measures.** `n = x/(x+scale)` bounds every
  measure, so one runaway count cannot swamp the rest. Missing measures leave the denominator
  instead of counting as zero. Every screen stores each term's points, so the score is always
  explainable. Rejected: z-scores per snapshot. They would make scores incomparable across
  snapshots, which the Diff stage needs.
- **Dead end.** An explored state below the depth cap with no edge onward except to itself.
  Mapped-but-unpressed edges count as onward, because a user can take them. Unexplored or
  depth-capped states are not judged, so the crawl budget does not create false dead ends.

## D8. Chart viewer (2026-11-24, PANT-1389)

- **One static site per build, no server.** `ariadne chart` writes HTML, plain JS, vendored
  libraries and a `data.js` that sets `window.ARIADNE_DATA`. It is a script rather than JSON
  because `fetch()` is blocked on `file://`. So the same folder opens from disk, attaches to a
  ticket, or publishes to any static host.
- **Cytoscape.js with ELK, as D0 planned.** ELK layered runs at build time in Node, so the page
  opens laid out, and the same options run again in the browser on Re-layout. That runs in a Web
  Worker over http(s), and on the main thread with `elk.bundled.js` from `file://`, where browsers
  refuse workers. Sections (nav areas) are compound nodes.
- **Our own SVG exporter instead of cytoscape-svg.** cytoscape-svg is GPL-3.0, which we do not
  want in a vendored, published bundle. `shared.js` draws the SVG from node positions (about 100
  lines). The build uses the same code for report SVGs, so Graphviz (`@hpcc-js/wasm`) is not
  needed yet. PNG uses Cytoscape's own renderer.
- **One scoring model.** The chart reads `measures.json` from `ariadne measure` (D7). When that is
  missing, it calls the same pure `measure()` at build time with the target config's `measure`
  block. It does not keep a second, graph-only score. A first draft did, and it disagreed with D7
  on dead ends. Computed snapshots have no contrast audit, and the viewer labels them "computed".
- **Colour is a single-hue ordinal ramp in 5 bins, with separate light and dark steps**, checked
  with the dataviz validator (docs/chart.md, Palette). Heavy, dead end and highlight are rings, not
  colours. A sortable table view carries the same data, so nothing depends on colour alone.
- **Filters are a small text language plus chips**, not a query builder. "controls > 100", "flows
  > 10 steps" and "dead ends" read the way the ticket wrote them, and they fit on a phone. Role and
  viewport are pickers, because each snapshot is one role and one viewport.
- **Deferred:** Sigma.js with Graphology (D0's fallback past about 5k nodes; flayr signed-out is
  far below that), and React Flow drill-downs for a single flow (the Flows panel highlights the
  path in place for now). The Guide stage can add React Flow when it needs step-by-step views.

## D9. Signed-in crawls, main flows and the report (2026-11-24, PANT-1390)

- **Sign-in through Clerk's development test addresses, not testing tokens.** `@clerk/testing`
  ticket sign-in (flayr's e2e fixtures) needs the instance's secret key. Clerk dev instances
  verify `+clerk_test` addresses with a fixed code and no secret, and flayr's own e+ e2e uses the
  same addresses, so Ariadne creates its own `ariadne-<role>+clerk_test@flayr.social` users on
  dev. It refuses unless the origin is allow-listed and the page's Clerk key is `pk_test_`, so it
  cannot sign in to production even if pointed there by mistake. Paid tiers go through flayr's dev
  tier endpoint with a key from the environment (docs/auth.md).
  *Revised the same day:* dev sign-up turned out to sit behind a Cloudflare Turnstile check, so a
  new test user needs a Clerk testing token after all (dev secret key or a minted token from the
  environment, `sk_test_` only). Ariadne does not try to get past the check any other way.
- **WebSocket guard.** flayr's writes are Convex mutations over a WebSocket. The HTTP guard never
  sees them, so a click that slips past the name rules could still write. `safety.webSocketBlock`
  drops Convex `Mutation`/`Action` frames by default. Queries pass, so pages render.
- **Shortest and typical, side by side.** The shortest path is a lower bound nobody walks; real
  users follow what is visible and go through the nav page they know. The typical path is a
  weighted shortest path (Dijkstra) with visibility and label costs plus `typicalVia` waypoints,
  all in config. Both report their heaviest screen. Observed medians from PostHog will sit next
  to them; until then the field is hand-entered and the report says "not yet".
- **Report is a static page.** One self-contained HTML file (no scripts, no fetches) plus
  markdown, built from `measures.json` so it can be regenerated without a browser. The ranking
  favours flows the crawl could not reach and heavy screens on many main flows (docs/report.md).

## D10. Guide API (2026-11-24, PANT-1391)

- **Routes come from the snapshot, not from a live crawl.** BFS gives the fewest steps over edges
  that lead to a known state. When two routes are equally short, the one that was performed beats
  one inferred from an href, because it was seen to work. The answer is a plain JSON
  `RouteAnswer`, and the HTTP API, the MCP tool, the CLI and the client all share it.
- **Goal matching is ours and boring on purpose.** It checks configured goals and aliases first,
  then key flows (`measure.flows`, so a flow is defined once), then word overlap with screens and
  controls, with stop words and light stemming. There is no embedding model. Answers are
  explainable, cheap and testable, and an agent in chat can rephrase. Anything below `minScore`
  comes back as "did you mean".
- **`from` maps to the base state of a route.** A URL cannot tell which menu or dialog is open.
  The base state (no dialog, default tab) is what the person sees after a page load, and the
  client re-routes from the live URL if that guess is wrong.
- **The live check reuses the crawler's collector.** The client bundles `collect.js`, so roles and
  accessible names are computed exactly as they were at crawl time. The fallback ladder runs
  key → test id → CSS path → role+name → href → loose name. Anything past the test id is drift, and
  no match is a break. Both go to a JSON-lines log that becomes the re-crawl list.
- **Driver.js for highlighting, wrapped, with a built-in fallback (D0).** Driver.js `highlight()`
  takes `element` as a function, so it draws around the element we resolved; we never hand it our
  selectors. The built-in ring lets clicks through and needs no dependency, so the client works on
  pages that do not ship Driver.js. Shepherd.js and Intro.js are AGPL and are not used.
- **The guide never presses anything.** The client highlights and waits for the person's own click
  or change. Risky controls stay mapped but never pressed (D3). When one finishes a route, the
  step says `agentMayActivate: false`, so an agent using Playwright MCP must leave it to the
  person.
- **A hand-rolled MCP stdio server, not the SDK.** Three tools and four methods fit in under 200
  lines and add no dependency. If we need resources, prompts or HTTP transport, switch to
  `@modelcontextprotocol/sdk`.
- **The server binds to localhost, has an explicit CORS list, and stores no personal data.** Drift
  reports are reduced to known fields with bounded strings, and the URL keeps only origin and
  path, because query strings can carry personal data.
- **Deferred:** a step-by-step flow view in the chart, ranking with drift history, and guide
  answers across roles (for example, "sign in first"). Today each answer comes from one snapshot.

## D11. Signed-in crawls of flayr production with the shared test accounts (2026-12-01, PANT-1574)

- **One account list, in Portunus.** The founder asked for the same test emails everywhere, so
  Ariadne reads `flayr-test-accounts-profile` (`FLAYR_TEST_ACCOUNTS`) and keeps no list of its own.
  The profile names the user id and the org to use, and Ariadne checks both against Clerk before
  signing in.
- **Production sign-in by ticket, held to stricter rules than D9.** D9 refused production
  outright. A crawl of what customers actually see needs the production instance, and the shared
  accounts live there, so production sign-in is now allowed only through a separate path,
  `ticketSignIn`. It works for one origin only (`https://flayr.social`), only `@ff.events`
  addresses, only an `sk_live_`/`pk_live_` pair, and only for a user id that Clerk confirms has
  that address and belongs to `use_org_id`. The token lives 120 s. The secret key is read into
  memory and never logged. The D9 dev path is unchanged.
- **Org guard, because one test user is an admin of a real customer.** beta-test-1 is also an
  admin of All That Technology. Route and button rules lower the risk but cannot rule it out, so
  the crawler checks Clerk's live org after every settle. A forbidden org, an org other than the
  expected one, or (when no org is expected) a change from the first org seen stops the run as
  `interrupted` with the reason. Org switching (`/touch`) stays blocked; only token refresh is
  let through.
- **Chunks, not one long session.** A full production crawl outlives a Clerk session. The runner
  crawls in 15-minute `--session-limit` chunks and re-checks the 6-hour storageState before each
  one, so a sign-in never goes stale mid-chunk.
- **Diff against the last complete run.** States match by signature id, routes and flows by
  name. "Notable" means a person should look: a main-nav section was not reached, a route went
  away, a new risky control appeared, a flow that used to be found is not found any more, or the
  two snapshots can't be compared. Added screens and score changes are reported but are not
  notable on their own.
