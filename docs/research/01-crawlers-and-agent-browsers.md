# Crawlers, state-graph builders and agent browsers

Scope: open-source crawlers that build a state graph of a web app, browser drivers and their accessibility-tree snapshots, LLM agent browsers, hosted computer-use APIs, and the research behind them. Each entry is judged against Ariadne's five parts: MAP (state graph per role and viewport, with every control's role, name, selector and box), MEASURE, CHART, GUIDE, DIFF. First target: flayr.social (Next.js + Clerk).

Method: nothing was installed or run. Every fact comes from docs, READMEs, papers, or registry and API lookups made on 2026-11-16. "Registry-checked" means the GitHub API, npm, PyPI or Maven Central returned the value that day. Star counts are a snapshot. The GitHub API rate limit ran out partway through, so a few repos have only README facts, and those are marked. "Unconfirmed" means I could not verify the fact.

## Summary table

| Tool | What it does | Licence | Cost | Self-host | API/MCP | Exports | Parts covered | Maintained | Verified how |
|---|---|---|---|---|---|---|---|---|---|
| Crawljax | Java crawler: fires DOM events through WebDriver and builds a state-flow graph (DOM states and event edges) | Apache-2.0 | Free | Yes (JVM + WebDriver) | Java API, CLI; no MCP | State-flow graph; `crawloverview-plugin` HTML report; `testcasegenerator-plugin` JUnit | MAP (partial), CHART (static report) | Upstream inactive: last release 5.2.3 on 2023-06-01, last commit 2023-06-19. ZAP ships a Crawljax 3.8.0 build (2026-04-02) and calls it "only updated sporadically" | Registry-checked (GitHub API, Maven Central, 2026-11-16); read (repo, ZAP changelog/blog) |
| Crawljax forks | Student/research forks (crawljax-extended, crawljax-go port, transformer-SAF) | Apache-2.0 (inherited; not checked per fork) | Free | Yes | No | Same as upstream | MAP | None has stars or visible traction | Registry-checked (GitHub search API, 2026-11-16) |
| ZAP Client Spider | Security crawler; a browser extension streams DOM events to ZAP, which owns a "Client Map" | Apache-2.0 (ZAP; not re-checked) | Free | Yes | ZAP API | Client Map inside ZAP (export format unconfirmed) | MAP (security-oriented) | Active (recommended since 2026-07-06) | Read (zaproxy.org blog/changelog, 2026-11-16) |
| FragGen | Research: Crawljax plus fragment-based state equivalence; generates JUnit/WebDriver tests | Unconfirmed (artifact is a Zenodo VM) | Free | VM only | No | Graph model, JUnit tests, HTML report | MAP (state-equivalence idea) | Research artifact (TSE, about 2021-22) | Read (arXiv 2110.14043, 2026-11-16) |
| WebMate | Research crawler (Saarland) building a usage-model graph; became Testfabrik AG's product | Proprietary (commercial) | Commercial (not checked) | Unconfirmed | Unconfirmed | Usage model | MAP | Research archived; product status unconfirmed | Read (Saarland pages, 2026-11-16) |
| WebExplor | Research: curiosity-driven RL web testing; builds an automaton while exploring | Unconfirmed | n/a | n/a | n/a | n/a | MAP (idea) | No public code found | Read (arXiv 2103.06018, 2026-11-16) |
| QExplore | Research: Q-learning web exploration; outputs a state-flow graph | MIT | Free | Yes | No | `Q.map`, graph view (format unconfirmed) | MAP | 14 stars; last commit unconfirmed | Read (repo page, 2026-11-16) |
| AutoE2E | Research (UBC, ICSE 2025): LLM infers app "features" while doing BFS exploration, then emits Selenium E2E tests | None stated | Free plus LLM tokens (Claude 3.5 Sonnet in paper) | Yes (Python, MongoDB Atlas) | No | Feature DB, Selenium tests | MAP (feature inference), GUIDE (feature to action) | 16 stars, 11 commits; research code | Read (arXiv 2408.01894, repo, 2026-11-16) |
| Guardian | Research (ISSTA 2024): runtime that constrains LLM UI exploration, replans and restores state | Unconfirmed | n/a | n/a | n/a | n/a | GUIDE (idea) | Android only | Read (ISSTA page, 2026-11-16) |
| GATOR | Static analysis for Android window transition graphs | Unconfirmed | Free | Yes | No | WTG | MAP (Android, static) | Old (about 2015-18) | Read (papers, 2026-11-16) |
| profiq/ai-web-explorer | LLM explorer (Playwright, Python) mapping a site as a state machine with page descriptions | Unconfirmed | Free plus OpenAI tokens | Yes | No | `dot`, `json` (resumable), `jsonsimple` | MAP, CHART (dot) | 4 stars; last commit unconfirmed | Read (repo page, 2026-11-16) |
| Screen Map (agent skill) | Agent skill: zero-dependency CDP crawler plus passive recorder; builds `.screen-map/map.json` of screens and actions, answers `route --to` | MIT | Free | Yes (Node ≥22, local Chrome) | CLI used by agents (Claude Code/Codex skill); not an MCP server | `map.json` (schema v2), `map.md` with Mermaid, Playwright snippets per route | MAP, GUIDE (routes), DIFF (per-edge commit provenance), CHART (Mermaid) | Active (repo pushed 2026-11-16); 0 stars | Registry-checked (GitHub API) + read (README, SKILL.md, map-schema.md, 2026-11-16) |
| Playwright | Browser automation (Chromium/Firefox/WebKit). `ariaSnapshot()` returns the accessibility tree as YAML; `toMatchAriaSnapshot`; codegen | Apache-2.0 | Free | Yes | Node/Python/Java/.NET API | Aria YAML (opt. `boxes`, `mode:'ai'` with refs), traces, screenshots, HAR | MAP (primitive), MEASURE (primitive), DIFF (aria snapshot compare) | Very active: npm 1.65.1 on 2026-11-13; 100k stars | Registry-checked (npm, PyPI, GitHub API) + read (docs, 2026-11-16) |
| Playwright MCP | MCP server exposing Playwright via accessibility snapshots and element refs | Apache-2.0 | Free | Yes | MCP | Snapshots (opt. `[box=…]`), screenshots, traces, video, storage state | GUIDE (drive + `browser_highlight`), MAP (manual) | Very active: `@playwright/mcp` 0.0.85 on 2026-11-09 (still 0.0.x) | Registry-checked + read (README, 2026-11-16) |
| Playwright CLI | Token-efficient CLI with agent skills; snapshot refs saved to YAML files | Apache-2.0 | Free | Yes | CLI | YAML snapshots in `.playwright-cli/`, `--boxes` | GUIDE, MAP (manual) | Active: `@playwright/cli` 0.1.24 on 2026-11-10 | Registry-checked (npm) + read (README) |
| Chrome DevTools MCP | MCP server for Chrome DevTools (Puppeteer underneath): traces, network, console, screenshots, input | Apache-2.0 | Free | Yes | MCP | Perf traces, screenshots, network data (snapshot format unconfirmed) | MEASURE (perf), GUIDE (drive) | Active: npm 1.13.0 on 2026-11-11 | Registry-checked (npm) + read (README) |
| Puppeteer | Chrome/Firefox CDP/BiDi automation; `page.accessibility.snapshot()` returns an AX tree as JSON | Apache-2.0 | Free | Yes | Node API | AX tree JSON, screenshots, traces | MAP/MEASURE (primitive) | Very active: npm 25.17.0 on 2026-11-10 | Registry-checked + read (pptr.dev) |
| Browser Use | LLM browser agent; v1 writes Python in a REPL over raw CDP; local or cloud browser | MIT | OSS free; cloud browsers $0.06/browser-hour (README) | Yes (local Chrome) | Python lib, CLI, MCP server, cloud API | Result object (final result, structured output, judgement, cost) | GUIDE (task execution) | Very active: PyPI 1.0.6 on 2026-11-16; 121k stars | Registry-checked + read (README) |
| Stagehand | SDK (TS/Python/Go) with `act`/`extract`/`observe` plus Playwright-style API | MIT | OSS free; Browserbase $0-99/mo plus $0.10-0.12/browser-hour | Yes (local Chrome) | SDK; Browserbase MCP (hosted, needs key) | `observe()` returns elements with selectors; extract to schema | GUIDE, MAP helper (`observe`) | Very active: npm 4.4.0 on 2026-11-04 | Registry-checked + read (README, pricing) |
| Skyvern | Vision-LLM browser automation with no-code workflow builder; Playwright-compatible SDK | AGPL-3.0 | OSS free; cloud $29/$149/mo (credits) | Yes (pip, Docker Compose) | REST API (port 8000), Python/TS SDK, MCP | Extracted data, files, livestream; workflow export unconfirmed | GUIDE (task runs) | Very active: v1.0.58 on 2026-11-15 | Registry-checked + read (README, pricing) |
| Steel Browser | Self-hostable browser-session API (sessions, cookies, proxies, stealth), CDP endpoint | Apache-2.0 | OSS free; cloud $0 plus $0.10/h, or $250/mo plus $0.08/h | Yes (Docker) | REST plus CDP (Puppeteer/Playwright/Selenium); MCP not documented | Screenshots, PDF, markdown, session replay in UI | Infra only | Active: v0.5.5-beta on 2026-10-31; `steel-sdk` 0.23.0 on 2026-11-10 | Registry-checked + read (README, pricing) |
| LaVague | "World Model + Action Engine" agent framework that generates Selenium/Playwright code | Apache-2.0 | Free plus LLM | Yes | Python | Generated action code, logs | GUIDE (historic) | Abandoned: last commit 2025-01-21, last PyPI release 1.1.19 on 2024-08-05 | Registry-checked (GitHub API, PyPI) |
| Agent-E | AG2/AutoGen browser agent with accessibility-tree DOM distillation (`mmid` attributes) | MIT | Free plus LLM | Yes | FastAPI endpoint | Chat logs | GUIDE (historic) | Stale: last default-branch commit 2025-05-12 | Registry-checked (GitHub API) + read (README) |
| Anthropic computer use | Claude tool: screenshot plus mouse/keyboard actions; `computer_toolset_20260801` is stable in the API | Proprietary API (quickstart demo MIT) | Per-token API pricing | Agent loop is yours; model is hosted | Claude API | Screenshots/actions in your loop | GUIDE (pixel-level fallback) | Current | Read (platform.claude.com docs, 2026-11-16) |
| OpenAI computer use | Responses API `computer` tool (`gpt-6.1-sol` in examples); `computer-use-preview` superseded | Proprietary API | Per-token | Loop is yours; model is hosted | Responses API | `computer_call` actions | GUIDE (fallback) | Current; GA status not stated on page | Read (developers.openai.com docs, 2026-11-16) |
| arXiv 2410.17258 | Paper: web app as knowledge graph (state nodes, action edges) built by LLM agents | CC BY 4.0 (paper) | n/a | n/a | n/a | n/a | MAP (concept) | Single v1 (2024-10-06); no code | Read (arXiv abs + HTML, 2026-11-16) |
| WebCanvas / Mind2Web-Live | Live web-agent benchmark with "key node" intermediate checkpoints | MIT | Free | Yes | Python | HTML, screenshots, DOM, AX tree, videos, actions; `out.json` | GUIDE evaluation | Last release v0.0.4 (2024-12-26); last push 2025-07-07 | Registry-checked + read (README) |
| Synapse | ICLR 2024: state abstraction plus trajectory-as-exemplar prompting with exemplar memory | No SPDX (NOASSERTION) | Free | Yes | Python | Exemplar memory | GUIDE (idea: reuse trajectories) | Last push 2026-01-07 | Registry-checked + read |
| AutoDroid / DroidBot | Android: explore app, build UI Transition Graph, feed LLM memory | DroidBot MIT (not re-checked) | Free | Yes | Python | UTG (JSON/HTML in DroidBot) | MAP+GUIDE pattern (Android) | Research | Read (arXiv 2308.15272) |
| Temac / screen-transition-graph papers | Temac: model-based tester builds an STG, an LLM summarises it into a knowledge base, a navigator picks states. 2506.02529: Selenium-crawled page graph plus LLM test writing | Unconfirmed | n/a | n/a | n/a | n/a | MAP+GUIDE pattern | 2025 papers | Read (search abstracts only) |
| UI complexity metrics (Miniukovich & De Angeli; Riegler & Holzmann; AIM) | Screenshot/structure metrics: clutter, contour density, element count, misalignment, density, colour/typography | n/a | n/a | AIM service exists (licence unconfirmed) | n/a | n/a | MEASURE (definitions) | Literature 2014-2020 | Read (search abstracts; full texts not read) |

## Per-tool notes

### Crawljax and successors
- Crawljax is the reference "state-flow graph" crawler. It fires events through Selenium WebDriver, compares DOMs to detect new states, and has a plugin API. Its plugins are `crawloverview-plugin` (HTML report with the graph), `testcasegenerator-plugin`, and `test-plugin`. Modules: `cli`, `core`, `examples`, `vips_selenium`.
- Status: GitHub shows 559 stars and Apache-2.0. The last release is `crawljax-5.2.3` (2023-06-01, also on Maven Central) and the last commit is 2023-06-19. In practice it is unmaintained.
- ZAP's AJAX Spider still embeds Crawljax; its changelog shows "Update Crawljax to version 3.8.0" on 2026-04-02. Since 2026-07-06 ZAP recommends its own Client Spider instead. ZAP's reason: Crawljax "is only updated sporadically", is a dependency ZAP "cannot easily fix", repeats paths and misses others. The Client Spider owns its state and streams DOM events from a browser extension.
- Forks found by GitHub search all have 0 stars: `student-7553/crawljax-extended` (2026-09), `chris85618/crawljax`, `postfix/crawljax-go` (Go port, 2026-01), `lgk03/transformer-crawljax`. None is a maintained successor.
- Ideas worth taking: state abstraction functions (DOM-diff thresholds) and FragGen's fragment-based equivalence. FragGen reports 62% higher precision and 70% higher recall of inferred models than whole-page comparison. It is built on Crawljax; the artifact is a Zenodo VM, doi:10.5281/zenodo.4007539.
- Sources: https://github.com/crawljax/crawljax, https://github.com/crawljax/crawljax/tree/master/plugins, https://www.zaproxy.org/docs/addons/spiderajax/changelog/, https://www.zaproxy.org/blog/2026-07-06-client-spider-now-recommended/, https://arxiv.org/abs/2110.14043

### Research state-graph crawlers
- **WebMate** (Dallmeier, Zeller et al., Saarland, 2012-13): usage-model graph, where nodes are DOM states and edges are single interactions. It was commercialised as Testfabrik AG and the research page is archived. Sources: https://www.st.cs.uni-saarland.de/publications/files/webmate-swqd-2013.pdf
- **WebExplor** (Zheng et al., ICSE 2021): curiosity-driven RL that builds a high-level automaton while testing. No public repo found. A different project with a similar name, `hkust-nlp/WebExplorer`, is an LLM info-seeking agent. Source: https://arxiv.org/abs/2103.06018
- **QExplore** (Sherin et al., JSS 2023): Q-learning exploration with a mock-data form filler; reverse-engineers a state-flow graph. MIT, 14 stars. It has no drag-and-drop support and its README calls it "work in progress". Source: https://github.com/salmansherin/QExplore
- **AutoE2E** (Alian, Mesbah et al., UBC, ICSE 2025): BFS exploration. An LLM (Claude 3.5 Sonnet, LangChain) infers features per state and stores Feature and Action-Feature databases, then emits Selenium tests. It reports 79% feature coverage, with Crawljax as a baseline. Repo: no licence, 16 stars, needs MongoDB Atlas. Sources: https://arxiv.org/abs/2408.01894, https://github.com/parsaalian/autoe2e
- **Guardian** (Ran, Wang, Xie et al., ISSTA 2024): Android, not web. It offloads state management and constraints from the LLM to a runtime, prunes invalidated actions, restores state and replans. Source: https://2024.issta.org/details/issta-2024-papers/77/Guardian-A-Runtime-Framework-for-LLM-based-UI-Exploration
- **GATOR** (Rountev, OSU): static Android window transition graphs. Not applicable to web.
- **profiq/ai-web-explorer**: Playwright plus OpenAI explorer. Outputs `dot` graph and resumable `json`. Tiny project (4 stars). Source: https://github.com/profiq/ai-web-explorer
- **Temac** (arXiv 2506.00520) and **screen-transition-graph E2E** (arXiv 2506.02529): 2025 papers that run model-based tester → state graph → LLM summary/knowledge base → navigator. This is the same MAP→GUIDE pipeline Ariadne wants. Only abstracts were read.

### Screen Map (agent skill), what it actually is
- An Agent Skill (agentskills.io format, for Claude Code and Codex) in `555cider/agent-skills`, path `skills/screen-map`. MIT, 0 stars, repo created 2026-05-04, pushed 2026-11-16. Install: `npx skillfish add 555cider/agent-skills screen-map`. The MCP Market listing (mcpmarket.com/tools/skills/screen-map) is only a catalogue entry, not an MCP server.
- It is not Playwright-based, despite the listing. `scripts/browser.mjs` is a zero-dependency Chrome driver over CDP (Node ≥22). The CLI commands are `crawl`, `record`, `route`, `state`, `actions`, `status`, `verify`, `report`, `invalidate`.
- Data model (`map.json` schema v2):
  - States are keyed by templated route plus a structural DOM signature, with `kind` page or overlay, headings, landmarks, forms and fields as evidence.
  - Transitions carry an action (`role`, `name`, `key`, `cssFallback`, `inNav`), a safety class (safe/mutating/destructive, fail-closed), a status (verified/observed/blocked/…), and flags for nondeterminism and replay failure.
  - Every entry has commit provenance (`commit`, `lastObservedCommit`, `verifiedAtCommit`).
  - `map.md` renders a Mermaid flowchart. `route` returns ordered steps plus a Playwright snippet and a confidence value.
- Other properties: auth pre-sequences, storage seeding, and a passive recorder that files a human-driven session into the same graph. By default it refuses hosts other than `localhost`/`127.0.0.1`.
- Gaps against Ariadne: bounding boxes are used only for visibility and click points, not stored. There is no viewport or role dimension in the schema (unconfirmed beyond the schema doc) and no metrics. A sibling skill, `ui-audit`, does measure contrast, overflow, tap targets and similar on the live DOM.
- Sources: https://github.com/555cider/agent-skills/tree/HEAD/skills/screen-map (README.md, SKILL.md, references/map-schema.md), https://mcpmarket.com/tools/skills/screen-map

### Playwright (core)
- `locator.ariaSnapshot()` / `page.ariaSnapshot()` (added in v1.49) return YAML lines of the form `- role "name" [checked|disabled|expanded|level|pressed|selected…]` with `/url` for links. Options:
  - `mode: 'ai'` (v1.59) adds element `ref`s.
  - `depth` (v1.59).
  - `boxes: true` (v1.60) adds each element's bounding box.
- `expect(...).toMatchAriaSnapshot()` compares structure, with partial matching and `/children` modes `contain|equal|deep-equal`. It is the obvious per-screen DIFF primitive. Codegen has an "Aria snapshot" tab and an "Assert snapshot" action.
- Also relevant: `locator.boundingBox()`, `storageState` (a Clerk session can be reused per role), device and viewport emulation, tracing and HAR. Apache-2.0. npm 1.65.1 (2026-11-13), PyPI 1.65.2.
- Sources: https://playwright.dev/docs/aria-snapshots, https://playwright.dev/docs/api/class-locator

### Playwright MCP and Playwright CLI
- **Playwright MCP** drives the browser from accessibility snapshots, with tools targeting refs or selectors.
  - Tool groups: core (`browser_snapshot`, `browser_click`, `browser_navigate`, `browser_find`, network/console…), plus optional `--caps` for network, storage, devtools (`browser_highlight`, `browser_annotate`, recording, tracing, video), vision (xy mouse), pdf, and testing (`browser_generate_locator`, verify-*).
  - `--snapshot-boxes` adds `[box=x,y,w,h]`. `--storage-state`, `--user-data-dir` and `--isolated` handle auth profiles.
  - Its README states it "is not a security boundary".
  - Version 0.0.85 (2026-11-09), so the API is still pre-1.0.
- **Playwright CLI** (`@playwright/cli` 0.1.24) is the same engine as a token-efficient CLI with skills. It saves snapshot YAML to `.playwright-cli/` and accepts `--boxes`.
- Sources: https://github.com/microsoft/playwright-mcp, https://github.com/microsoft/playwright-cli

### Chrome DevTools MCP and Puppeteer
- Chrome DevTools MCP (npm 1.13.0, 2026-11-11, Apache-2.0, about 57.7k stars on its page) adds performance traces, network analysis and source-mapped console messages. It is useful for performance-type MEASURE, not for graph building. Its snapshot format was not documented on the README page. Source: https://github.com/ChromeDevTools/chrome-devtools-mcp
- Puppeteer (npm 25.17.0, 2026-11-10): `page.accessibility.snapshot({interestingOnly})` returns a `SerializedAXNode` tree as JSON. It is Chromium-centric and has no aria-YAML or snapshot-assert equivalent. Source: https://pptr.dev/api/puppeteer.accessibility.snapshot

### LLM agent browsers
- **Browser Use**: MIT, 121k stars, PyPI 1.0.6 (2026-11-16).
  - v1 changed design: the LLM writes Python in a persistent REPL using browser-harness helpers and raw CDP.
  - `Browser()` defaults to Browser Use Cloud ($0.06/browser-hour per README). Local Chromium and attach-to-Chrome are supported.
  - LLMs: OpenAI-compatible, Anthropic, Google, and their own `bu-4.0`. It ships an MCP server and skills.
  - Results come back as a final result, structured output, judgement and cost. No site graph is persisted.
  - The npm `browser-use` package is an unofficial TS port.
  - Source: https://github.com/browser-use/browser-use
- **Stagehand** (Browserbase): MIT, npm 4.4.0 (2026-11-04), TS/Python/Go.
  - `act`/`extract`/`observe`. `observe()` returns elements with a `selector` usable in Playwright locators, which makes it a candidate "find the control for intent X" step in GUIDE.
  - Server-side action caching only on Browserbase.
  - The MCP server is hosted and needs a Browserbase key.
  - Browserbase pricing: Free (1 browser-hour), $20/mo Developer, $99/mo Startup, overage $0.10-0.12 per browser-hour.
  - Sources: https://github.com/browserbase/stagehand, https://www.browserbase.com/pricing
- **Skyvern**: AGPL-3.0 (a copyleft concern if embedded and distributed or served), v1.0.58 (2026-11-15).
  - Vision-LLM actions, workflow blocks, Playwright-compatible SDK, REST API, MCP, Docker Compose self-host.
  - Cloud: $29/mo (30k credits), $149/mo (150k credits).
  - Sources: https://github.com/Skyvern-AI/skyvern, https://www.skyvern.com/pricing
- **Steel Browser**: Apache-2.0, browser-session infrastructure (Docker image `ghcr.io/steel-dev/steel-browser`, CDP on 9223, no auth on its ports). Puppeteer, Playwright and Selenium connect to it. Session replay in UI. Cloud from $0 plus $0.10/h. Not an agent. Sources: https://github.com/steel-dev/steel-browser, https://steel.dev/pricing
- **LaVague**: Apache-2.0. Last commit 2025-01-21, last PyPI release 2024-08. Treat as abandoned (no archive banner). Source: https://github.com/lavague-ai/LaVague
- **Agent-E**: MIT, AG2-based, accessibility-tree DOM distillation. Last default-branch commit 2025-05-12, so stale. Source: https://github.com/EmergenceAI/Agent-E

### Hosted computer use (brief)
- **Anthropic**: `computer_toolset_20260801` (stable, no beta header, `anthropic-version: 2026-10-21`) has 17 actions, including `zoom`. Older `computer_20251124`/`computer_20250124` need beta headers. Reference implementation: `anthropics/claude-quickstarts/computer-use-demo` (MIT). Source: https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool
- **OpenAI**: Responses API `computer` tool. Examples use `gpt-6.1-sol`; `gpt-6-astra` is recommended for a code-execution (Playwright) variant. The older `computer-use-preview` is marked for migration. Source: https://developers.openai.com/api/docs/guides/tools-computer-use
- Both are pixel and coordinate based. They suit a fallback for controls with no accessible name, not the primary MAP mechanism.

### arXiv 2410.17258 and related papers
- **"Representing Web Applications As Knowledge Graphs"**: Yogesh Chandrasekharuni (Skil Inc, USA), sole author, v1 2024-10-06, cs.IR, CC BY 4.0, preprint only.
  - Nodes are states (screenshot, page source, metadata such as cookies/session). Edges are user actions tied to DOM elements; an action counts only if it changes state.
  - A multimodal LLM "Reasoning Agent" proposes actions, a re-ranker orders them by entropy/reward, and a fine-tuned "Next Actions" model picks one. Rewards range from -1 to +1.
  - Evaluated on one site (Dentomart) against a Scrapy baseline: 95 vs 24 states, 18x slower.
  - No code. State equivalence, driver and base model are unspecified. Conceptually it matches Ariadne's MAP but cannot be reused.
  - Sources: https://arxiv.org/abs/2410.17258, https://arxiv.org/html/2410.17258v1
- **AutoDroid** (arXiv 2308.15272): DroidBot explores the app, builds a UI Transition Graph, and an LLM summarises element functions into app memory used at task time. AutoDroid-V2 uses an element transition graph. This is the closest "map then guide" precedent, but it is Android only.
- **Synapse** (ICLR 2024, `ltzheng/synapse`): state abstraction plus storing whole trajectories as exemplars. Relevant to GUIDE: retrieve a recorded flow and replay it as a prompt.
- **WebCanvas / Mind2Web-Live**: 542 live tasks with 2,439 "key node" checkpoints. The key-node idea fits "steps per key flow" checks and GUIDE evaluation.
- **UI complexity metrics**:
  - Miniukovich & De Angeli (AVI 2014): screenshot metrics for clutter, symmetry, contour density, figure-ground contrast and colour variability, explaining about 50% of rated complexity across 140 pages.
  - Riegler & Holzmann: 8 metrics, including element count, misalignment, density, smallness, colour and typography.
  - Aalto Interface Metrics (AIM) implements many of them.
  - These are candidate MEASURE definitions. Full texts not read.

## Implications for Ariadne

**MAP.** No maintained open-source tool outputs what Ariadne needs: a state graph per role and viewport, with every control's role, name, selector and box. Build a thin crawler on Playwright rather than adopting a crawler.
- Per state, capture `page.ariaSnapshot({ mode: 'ai', boxes: true })`. It gives roles, names, states, refs and boxes in one call.
- Use `storageState` per Clerk role and Playwright device descriptors per viewport.
- State identity: copy Screen Map's design (templated route plus structural signature, overlays as their own states, fail-closed action safety classes, per-edge commit provenance). Consider FragGen's fragment-level equivalence for Next.js layouts with shared chrome.
- Screen Map is the closest existing artefact (MIT, readable schema, routes, Mermaid, recorder). Fork or borrow its model, or interoperate with its `map.json`, rather than depend on it: 0 stars, a single author, CDP-only, localhost-only by default, no viewport/role dimension, no stored boxes.
- Crawljax is unmaintained and Java/WebDriver; use it only for ideas. Research tools (AutoE2E, QExplore, 2410.17258) are not production-grade.
- An LLM (Stagehand `observe` or a Claude call) is useful only to label states and fill forms, not to drive the core crawl.

**MEASURE / DIFF.** Playwright aria snapshots plus `toMatchAriaSnapshot` give structural per-screen diffs for free. Graph-level diffs (nodes and edges added or removed, steps per flow) must be built. Complexity metrics have to come from the literature (Miniukovich, Riegler/Holzmann, AIM) and from Screen Map's sibling `ui-audit` (contrast, tap targets). No crawler here computes them.

**GUIDE.** Use Playwright MCP (or Playwright CLI) as the runtime. Ref-based actions plus `browser_highlight`/`browser_annotate` (devtools cap) already cover highlighting the next control on a real page. The agent resolves "how do I…" by pathfinding over Ariadne's graph, as Screen Map's `route` does, then confirms the live control by role and name before each step. Temac, AutoDroid and Synapse all point the same way: summarise the graph into a knowledge base and replay stored trajectories.
- Use computer use (Anthropic/OpenAI) and Skyvern-style vision only as a fallback for unlabeled controls.
- Browser Use, Stagehand and Skyvern are task executors without a persistent site model; they could consume Ariadne's graph but do not replace it.
- Skyvern's AGPL rules out embedding without legal review.
- An end-user overlay that highlights a control in the user's own browser (not an agent-driven one) is not provided by any tool here. It needs an injected script or extension, as ZAP's Client Spider does.

**Missing everywhere.** Role × viewport dimensions in the graph, stored control geometry over time, complexity scoring, an app-wide coloured graph chart (only Mermaid or `dot` dumps exist), and release-to-release graph diff. These are Ariadne's own work.

**Flayr-specific risks (assumptions, not verified).**
- Clerk sign-in widgets and bot protection may block automated sign-up, so seed sessions with `storageState`.
- Next.js client-side routing means URL alone is not a state key, which is why the signature/overlay model matters.
- Crawling must never take mutating actions against production (Screen Map's fail-closed policy is the model to copy). Use a staging or dev deployment.
