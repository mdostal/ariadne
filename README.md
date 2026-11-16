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
