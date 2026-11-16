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
