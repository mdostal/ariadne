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
