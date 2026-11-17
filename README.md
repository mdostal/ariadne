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

## Prior art (checked 2026-11-16)

- Crawljax: open-source crawler that outputs a state-flow graph of DOM states and transitions; no complexity metrics. A possible base.
- TestMu AI "Kane CLI Exploration": hosted agent that explores an app and maps screens and flows; complexity metrics not confirmed.
- "Screen Map" (MCP skill): deterministic graph of screens, modals and interactions.
- arXiv 2410.17258: web apps as knowledge graphs of states and actions, with complexity metrics; research prototype.
- Digital adoption platforms (WalkMe, Pendo, Appcues, Userpilot) do guided walkthroughs from hand-built tours, not from a crawled map.

None does map + measure + guide together; that is the gap.

## Status

**Map** (the crawler and graph model) is built: see [docs/decisions.md](docs/decisions.md) for why
it is Playwright from scratch with Crawljax's ideas, and [docs/graph-schema.md](docs/graph-schema.md)
for the snapshot format. Measure, Chart, Guide and Diff come next and read the same snapshots.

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
  Typing never presses Enter.
- One crawl per machine (`~/.ariadne/crawl.lock`), one browser, a delay of at least 250 ms
  between actions (flayr: 1 s), and a pause while the 1-minute load average is above `maxLoadAvg`
  (30 on dragon).
- Signed-in crawls use our own test accounts only (Clerk testing tokens / the dev test users in
  flayr's e2e fixtures), on dev.flayr.social, never prod sign-in with a real person's login.
