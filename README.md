# Ariadne

Ariadne gave Theseus the thread that maps the labyrinth and leads you through it. This repo does both for an app's UI.

## What it does

1. **Map.** Crawl a running web app as real users of each role (signed out, new trial, paid, admin), in desktop and phone viewports. Record every screen state, every action that leads from one to another, and where each control sits on screen.
2. **Measure.** For every screen: number of interactive controls, text density, depth from the start, required vs optional fields, modals, contrast problems (light and dark). For every key flow ("sign up and publish a first post", "build a campaign", "connect an ad account"): steps, clicks, typing, screens, and branches.
3. **Chart.** One graph of the whole app (screens as nodes, actions as edges), coloured by complexity, with each main flow as a highlighted path and its step count. Sort and filter: "pages with 100+ controls", "main flows over 10 steps", "dead ends".
4. **Guide.** Keep the graph as memory: each control's route, label, role and placement. Agents (in-app help, chat, MCP) use it to answer "how do I…", highlight the next control on the real page, and walk a person through a flow step by step.
5. **Diff.** Re-run after every release and show what got simpler or more complex, and which flows got longer.

## First target

flayr (https://flayr.social and dev.flayr.social), using our own test accounts only.

## Prior art and build-vs-buy (checked 2026-11-16, PANT-1393)

Full research: [docs/research/](docs/research/README.md). Decision: [docs/decisions.md](docs/decisions.md) (D0).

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
Crawljax's ideas. [docs/decisions.md](docs/decisions.md) D1–D6 cover the crawler design. D5 is the
`ariaSnapshot` spike on flayr.social: the in-page collector stays the capture source, and
`ariaSnapshot` agrees with it. [docs/graph-schema.md](docs/graph-schema.md) is the snapshot
format.

**Measure** is built (PANT-1388, D7). Per screen it reports controls (total and above the fold),
words, sections, form fields (required and optional), depth, modals, links out, and axe contrast
failures in light and dark. A complexity score is built from those, with weights and scales in
config. Per flow it reports steps, clicks, typing fields, screens, branches and dead ends.
Thresholds flag heavy screens and long flows. [docs/measures.md](docs/measures.md) has every
definition and the reasons for the weights.

**Chart** is built (PANT-1389, D8). `ariadne chart` turns snapshots into a static, publishable
site. Screens are nodes, coloured by complexity score and sized by control count. Actions are
edges, and nav areas are boxes. It has filters ("controls > 100", "flows > 10 steps", dead ends,
role, viewport), search, a details panel with the screenshot, controls and measures, flow
highlighting, a table view, phone layout and PNG/SVG export. See [docs/chart.md](docs/chart.md).

**Guide** is built (PANT-1391, D10). `GET /route?goal=…&from=…` answers "how do I…" with the
shortest route from the current screen. Every step carries the control's selector, label,
Playwright locator and placement. A client script highlights the next control on the live page
(Driver.js, or a built-in ring), checks it by role and name, and moves on as the person acts. It
re-routes when the control is gone and reports drift and breaks. An MCP server gives agents the
same answer. The guide never presses anything; risky final steps are left to the person. See
[docs/guide.md](docs/guide.md).

Diff is built (PANT-1574, below).

**Main flows and the report** (PANT-1390, D9): signed-in crawls of dev.flayr.social as our own
Clerk test users ([docs/auth.md](docs/auth.md)), a typical path next to the shortest one for every
flow, and `ariadne report`, a one-page ranking of the screens and flows that most need
simplifying, grouped by clean-up epic ([docs/report.md](docs/report.md)). flayr's six main flows
are in `configs/flayr-dev-trial.json` and `configs/flayr-dev-paid.json`. Reports live in
[docs/reports/](docs/reports/).

**Signed-in production crawls and diff** (PANT-1574, D11): `scripts/signin-flayr.ts` signs in to
flayr.social as the shared QA test accounts from the Portunus profile `flayr-test-accounts-profile`.
`scripts/recrawl-signed-in.sh` crawls in chunks at desktop, tablet and mobile, measures the
result, and runs `ariadne diff` against the previous run, checking every main-nav section. An org guard
stops the crawl if it ever sees a real customer's org. See [docs/signed-in-crawls.md](docs/signed-in-crawls.md).

Run summaries live in [docs/runs/](docs/runs/).

## Using the crawler

Needs Node 22+ and Playwright's Chromium (`npx playwright install chromium`).

```sh
npm install
npm test                 # unit + integration tests (local fixture app, no network)
npm run typecheck

# Crawl: one target, one role, one viewport -> one snapshot in runs/<snapshot-id>/
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport phone

# Long crawls in short, resumable invocations (stops cleanly; Ctrl-C/SIGTERM do the same)
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --session-limit 500
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --session-limit 500 \
  --resume runs/flayr-signed-out-desktop-<stamp>

# Summary: counts + top 20 heaviest screens by control count
npx tsx src/cli.ts summarize runs/<snapshot-id>/graph.json --out docs/runs/<date>-<target>-<role>-<viewport>.md
```

### Measuring a snapshot

```sh
# Contrast: revisit each state in each configured theme (flayr: twilight/light, flare/dark) and run axe.
# Polite like the crawler, takes the crawl lock, resumable; writes runs/<id>/contrast.json
npx tsx src/cli.ts contrast --config configs/flayr-signed-out.json runs/<snapshot-id> [--max-states 50] [--session-limit 500]

# Measures: no browser. Uses runs/<id>/contrast.json if present. Writes measures.json and
# screen_measures / flow_measures / contrast_failures tables into graph.sqlite.
npx tsx src/cli.ts measure --config configs/flayr-signed-out.json runs/<snapshot-id> --md docs/runs/<date>-measures.md [--top 20]
```

### Charting snapshots

```sh
# Crawl with "screenshots": true in the config to get screenshots in the panel.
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
answered too (see [docs/guide.md](docs/guide.md)).

### Signed-in crawls and the report

```sh
# Sign the role's own Clerk test user in (dev instances only); writes .auth/<role>.json
npx tsx src/cli.ts auth --config configs/flayr-dev-trial.json
npx tsx src/cli.ts crawl --config configs/flayr-dev-trial.json --viewport desktop --session-limit 500
npx tsx src/cli.ts measure --config configs/flayr-dev-trial.json runs/<snapshot-id>

# One page: flows (shortest vs typical vs observed median, heaviest screen) and screens to simplify, by epic
npx tsx src/cli.ts report --config configs/flayr-dev-trial.json runs/<trial>=trial runs/<paid>=paid \
  --html docs/reports/<date>-flayr.html --md docs/reports/<date>-flayr.md
```

Key flows, weights, scales and thresholds are under `measure` in the config, and themes under
`contrast` (see [docs/measures.md](docs/measures.md)).

Budget flags override the config for one run: `--max-states`, `--max-depth`, `--time-limit`,
`--per-route-cap`. `--app-version` sets the version when it cannot be detected (Ariadne reads
`<meta name="app-version">`, a Next.js build id, or the Vercel deployment id).

Each run writes `graph.json` (canonical), `graph.sqlite` (queryable) and `checkpoint.json`
(resume state). `runs/` is git-ignored; commit only summaries under `docs/runs/`.

### Configs, not constants

Everything target-specific is in a JSON config (`configs/*.json`), merged over the defaults in
`src/config.ts`: start URL, role (`storageState` for a signed-in test user), budgets, politeness,
safety patterns, routes to skip, typing rules (which text fields to fill, and with what), and
signature tuning (`ignoreQueryParams`, `ignoreSelectors` for carousels or tickers,
`similarityThreshold`). Viewports default to desktop 1280x800 and phone 390x844 (touch, mobile).

### Safety and politeness (enforced in code)

- Risky controls are mapped but never pressed: destructive or action verbs on buttons (publish,
  pay, delete, invite, send, post, …), form submits, sign-out, downloads, and links or auth that
  leave the app. They appear as edges with `activated: false`.
- Every non-GET/HEAD/OPTIONS request is aborted, and so are third-party analytics and ad pixels.
  Convex mutation/action frames on the WebSocket are dropped too (`safety.webSocketBlock`).
  Typing never presses Enter.
- One crawl per machine (`~/.ariadne/crawl.lock`), one browser, a delay of at least 250 ms
  between actions (flayr: 1 s), and a pause while the 1-minute load average is above `maxLoadAvg`
  (30 on dragon).
- Signed-in crawls use our own test accounts only (Clerk `+clerk_test` users on the dev
  instance, as in flayr's e2e), on dev.flayr.social, never prod sign-in with a real person's
  login. `ariadne auth` refuses non-allow-listed origins and any Clerk key that is not `pk_test_`. New test users need a Clerk testing token (`CLERK_SECRET_KEY`, `sk_test_` only) to pass the sign-up bot check; Ariadne never tries to solve it.
