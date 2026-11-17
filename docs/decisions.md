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
- No trial installs ran (no dragon access from this run; load above 30). PANT-1387 must confirm the Playwright `ariaSnapshot` + `boxes` approach on flayr.social with a short spike before building on it.
- A paid benchmark of TestMu Kane Exploration or Frigade needs the founder.

## D1. Crawler base: Playwright from scratch, with Crawljax's ideas (2026-11-16, PANT-1387)

**Spike question.** Should Ariadne build its crawler on Crawljax, or write its own on Playwright
and borrow the ideas?

**Crawljax** (Java, Selenium/WebDriver) is the reference design for crawling dynamic web apps into
a state-flow graph. What we borrow:

- the state-flow graph itself (states = DOM states, edges = events that change state);
- DOM-state comparison with "oracle comparators" that strip noise before comparing;
- candidate clickables, chosen by element rules, with include/exclude conditions;
- crawl conditions and budgets (max states, max depth, max runtime);
- going back to a state by reloading the index and replaying the event path.

**Why not use Crawljax itself:**

- It is Java plus Selenium. Ariadne's stack, Pantheon's agents and the later Measure, Chart and
  Guide stages are TypeScript/Node. Embedding a JVM crawler means two runtimes and a
  cross-language data handoff for every run.
- It has no accessibility-tree selectors. Ariadne's spec wants role and accessible name first,
  because the Guide stage needs selectors that survive markup changes. Playwright has these
  natively (`getByRole`), plus touch and phone emulation, request interception (needed to block
  analytics and every mutating request) and storage-state sign-in (needed for Clerk test users on
  dev.flayr.social).
- Its comparators hash DOM strings. On modern React and Next.js apps, class names, rotating
  carousels and counters make DOM strings unstable. A control-based signature (below) is both
  cheaper and more stable.
- The project is mostly dormant, and its plugins target older Selenium versions.

**Choice.** Playwright (Chromium) from scratch, in TypeScript, run with `tsx` (no build step).
Crawljax's model is kept and adapted:

| Crawljax idea | Ariadne |
|---|---|
| DOM state + comparators | State = normalized route + dialogs + selected tabs + the set of (role, normalized accessible name) of visible controls; sha256 → 16 hex chars. Near-duplicates on the same route merge (Jaccard ≥ 0.85, both sides changed); a strict superset (an opened menu) stays its own state. |
| Candidate clickables | Every interactive element from an in-page collector (native controls plus ARIA roles), outermost only. |
| Crawl conditions | `excludeRoutes`, safety classification (risky controls become edges but are never pressed), and per-route and per-state caps. |
| Back-tracking via index reload | `reach(state)`: go to the state's entry URL; if that does not reproduce the signature, reach the parent and replay the action that first led there. |
| Budgets | `maxStates`, `maxDepth`, `timeLimitSec`, `perRouteCap`, `maxActionsPerState`, plus a resumable checkpoint after every state. |

**Other options looked at:** Kane CLI and other LLM-driven explorers. They are good for
goal-directed tests, but they are non-deterministic and cost tokens per step, which is wrong for a
repeatable map that we diff over time. LLMs may later label the map; they do not build it.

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
