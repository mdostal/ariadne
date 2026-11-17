# Commercial AI QA and app-exploration products

This survey covers hosted and commercial AI test-generation and autonomous-exploration products. For each one it asks whether the product could stand in for Ariadne's MAP, MEASURE, CHART, GUIDE or DIFF parts. The question that matters most is whether it builds a state graph of the app (screens, actions, controls) that we can see and export, and whether it computes any complexity metrics.

Method: vendor sites, docs, pricing pages and GitHub orgs only, read on 2026-11-16 with WebSearch and WebFetch. Nothing was signed up for, installed or run. Where only a third-party aggregator had a figure, the row says so. "unconfirmed" means no first-party source was found.

Part codes: **M**=MAP, **Me**=MEASURE, **C**=CHART, **G**=GUIDE, **D**=DIFF. "partial" means the product does something adjacent but not what Ariadne needs.

## Summary table

| Tool | What it does | Licence | Cost | Self-host | API/MCP | Exports | Parts covered | Verified how |
|---|---|---|---|---|---|---|---|---|
| Octomind | **Shut down.** Product switched off end of May 2026, company wound down by end of June 2026. Was an AI E2E test generator built on Playwright | Proprietary SaaS; MIT client tools (MCP, CLI, GitHub Actions, private-location worker), all archived | n/a (defunct) | No | MCP and CLI repos archived, MIT | Was Playwright | none (defunct) | read (docs/pricing page, 2026-11-16): GitHub org (all visible repos archived), shutdown reports; octomind.dev did not resolve |
| QA Wolf | Managed service plus platform. Agents write Playwright/Appium tests. "Mapping AI" explores the app and outputs a list of test cases | Proprietary platform; Apache-2.0 CLI (`qawolf/qawolf`, runs flows locally/CI) | $1/web run, $2/mobile run (5-min blocks), no seat fees; "free runs" for new teams (number unstated) | No (not mentioned) | Hosted MCP (`app.qawolf.com/api/mcp`); REST API unconfirmed | Playwright/Appium code ("export any time") | M partial (test-case list, not a graph); D partial | read (docs/pricing page, 2026-11-16) |
| Meticulous | Recorder script captures dev/agent sessions; replays them on each PR against old vs new build; reports visual diffs | Proprietary | Not published (demo/sales); aggregators disagree | Unconfirmed (one aggregator mentions on-prem replay on enterprise tier) | CLI, MCP server, REST API/SDK listed in docs nav | Unconfirmed; stores recorded network responses and storage per session | D partial (visual diff per PR) | read (docs/pricing page, 2026-11-16): homepage, docs, FAQ; /pricing returned 404 |
| Checksum | Generates and heals Playwright E2E tests in your repo; API-test agent; "Results as a Service" with human verification | Proprietary | Priced by workflows maintained (tiers Emerging 50 / Scaling 200 / Enterprise 400+, per third-party); no $ published | Unconfirmed | Unconfirmed (CI integration only on homepage) | Playwright code in your repo | none (test gen only) | read (docs/pricing page, 2026-11-16): homepage; tier names from aggregators |
| Momentic | CLI-first AI testing. Tests are YAML in repo; "Mo" explore agent runs over a live app from a brief and reports findings | Proprietary; CLI licence unconfirmed | Free $0 (includes $50 usage/mo, 5 browsers); Scale $500/mo; Enterprise custom | No (not mentioned) | MCP on all plans; CLI | Momentic YAML; results as JUnit/JSON/playwright-json. No Playwright exporter (one-time enterprise "eject" on termination) | M partial (explore findings, no documented map); D partial | read (docs/pricing page, 2026-11-16) |
| TestMu AI (ex-LambdaTest) KaneAI / Kane CLI / **Kane Exploration** | NL test authoring. **Exploration**: agent crawls a URL in up to 20 cloud browsers and builds a per-project map of screens, controls, flows and screen states, grouped into business areas and tagged New/Changed per re-run. Also per-screen checks: console, network, broken links, slow requests, axe-core a11y | Proprietary service; Kane CLI client is Apache-2.0 (`lambdatest/kane-cli`) | KaneAI Starter $17, Pro $89, Max $179 per agent/mo (annual; table also shows $19/$99/$199); "Free Forever" tier listed. Exploration only on **Max**: 3 sessions per licence | No (cloud browsers; tunnel for localhost) | CLI (`kane-cli explore run --url`, `explore view`), NDJSON `--agent` output, agent skill; MCP not mentioned in CLI README | Map export **not documented** (viewed via `explore view` live graph); tests as `_test.md`; sealed `.evidence` packs | **M yes (closest)**, Me partial (a11y/errors, not complexity), C partial (in-app graph view), D partial (New/Changed per re-run); G no | read (docs/pricing page, 2026-11-16): product page, launch blog, kane-cli README, pricing page |
| Testim (Tricentis) | AI-assisted recorder/NL authoring, smart self-healing locators; Salesforce/mobile | Proprietary | Free Community tier (per aggregator, around 1000 runs/mo); paid via sales | Unconfirmed | Unconfirmed (docs mention local runs and CI) | Code export unconfirmed | none | read (docs/pricing page, 2026-11-16): testim.io homepage; free tier from third party |
| Autify Nexus / Genesis | Nexus: Playwright-based low-code platform. Genesis: requirements/PRDs to test cases and Playwright code; webinar says an agent explores the site to collect real locators | Proprietary | Not published; 14-day / 1-month "core features" trial (no AI or cloud by default) | **On-prem execution** in full version | Unconfirmed | Editable Playwright scripts | none (test gen; locator exploration only) | read (docs/pricing page, 2026-11-16) |
| Applitools Autonomous | NL / recorder tests plus Visual AI. "Full website test" lists pages **from sitemap.xml** and screenshots each as a baseline; later runs flag changed, added, removed or broken pages | Proprietary | Starter $667/mo (annual, 1,000 page checkpoints); Professional and Enterprise custom; free trial | Private cloud (Pro add-on, Enterprise incl.); on-prem add-on (Enterprise) | REST/SDKs (Eyes); MCP unconfirmed | Screenshots/baselines; graph none | M partial (page list from sitemap, no actions/edges); D partial (visual page-level diff) | read (docs/pricing page, 2026-11-16): platform-pricing, Autonomous docs |
| mabl | Low-code cloud testing; "Active Coverage" (2026-04-23): agentic authoring, healing, failure analysis; "Application Summaries" built from test activity; older link-crawler | Proprietary | Custom quote; 14-day trial; local runs free; cloud from 500 credits/mo | No (hosted MCP only; local MCP deprecated 2026-05-18) | Hosted MCP (`mcp.mabl.com`), CLI | Results reports; Playwright export unconfirmed | M partial (link-crawler, summaries not exportable as far as found) | read (docs/pricing page, 2026-11-16) |
| Functionize ("Studio") | NL description to test; builds, runs, heals; "learns your app" each run | Proprietary | Homepage: Free $0, Growth $20/mo, Scale $100/mo, Enterprise custom (aggregators cite much higher legacy enterprise pricing) | Unconfirmed | MCP integration; API unconfirmed | Unconfirmed | none | read (docs/pricing page, 2026-11-16): homepage |
| ProdPerfect | **Pivoted**: now AI testing for mainframe/legacy modernization. Discovery Engine maps workflows from source/JCL/transaction logs; outputs Playwright for modernized app | Proprietary, consulting engagement | Not published (consultation) | n/a | Unconfirmed | Plain-English cases, Playwright | not applicable (legacy-terminal focus) | read (docs/pricing page, 2026-11-16): homepage |
| Reflect (SmartBear) | No-code recorder plus NL/AI steps, self-healing | Proprietary | Premium/Advanced/Enterprise by credits (5k/20k/40k), prices via sales; 14-day trial | Unconfirmed | API testing feature; product API unconfirmed | Unconfirmed | none | read (docs/pricing page, 2026-11-16): SmartBear pricing page |
| Rainforest QA | No-code visual tests; "AI Test Planner automatically maps your app and suggests what to test" | Proprietary | Sales only | Unconfirmed | CLI; API/MCP unconfirmed | Proprietary no-code tests (Playwright export not mentioned) | M partial (suggested test list; map not shown) | read (docs/pricing page, 2026-11-16) |
| Ghost Inspector | Recorder-based browser tests, screenshots, monitoring | Proprietary | Starter $109, Growth $225, Scale $449/mo (annual); 14-day trial; no free tier | No | REST API | Own JSON, Selenium IDE .side/.html | none (no crawl, AI unconfirmed) | read (docs/pricing page, 2026-11-16) |
| testRigor | Plain-English tests; can generate tests from production usage via a JS library | Proprietary | Not on homepage (pricing URL 404); open-source tier unconfirmed | Unconfirmed | MCP (Claude Code); CLI linked | Unconfirmed | none (usage-derived tests, no map) | read (docs/pricing page, 2026-11-16): homepage |
| QA.tech | Agents crawl the app and keep a **knowledge graph** (page nodes, interaction nodes); generate and run tests | Proprietary | Free trial (10 credits); Starter $89/mo; Growth/Enterprise custom | No (SSH tunnel on Enterprise) | API, MCP, CLI on paid tiers | Graph export not documented; "test definitions portable" | M yes internally (graph not exposed as far as found) | read (docs/pricing page, 2026-11-16): pricing.md, blog |
| Qodex.ai | API discovery from repo/OpenAPI/Postman; API tests | Proprietary | Unconfirmed | Unconfirmed | Unconfirmed | Code to GitHub | none (APIs, not UI) | read (docs/pricing page, 2026-11-16): search snippets of docs/G2 |

## Per-tool notes

### Octomind
Founders announced the closure in April 2026: product off end of May 2026, company wound down by end of June 2026. The GitHub org `OctoMind-dev` has 13 repos. All 10 visible ones are archived and MIT: `octomind-mcp`, `cli`, `debugtopus`, `private-location-worker`, and GitHub/Azure actions. They are clients of a dead API, so there is nothing reusable for MAP. octomind.dev did not resolve via DNS on 2026-11-16.
Sources: https://github.com/OctoMind-dev, https://octomind.dev/blog/a-letter-to-our-users-customers-and-readers/ (search snippet only), https://rywalker.com/research/octomind

### QA Wolf
Pay per run ($1 web / $2 mobile). Tests are Playwright/Appium and can be exported. Hosted MCP. "Mapping AI" (live for select users) explores the app and outputs a structured list of AAA-format test cases. No graph view or export of the map is described. The `qawolf/qawolf` repo is an Apache-2.0 CLI/SDK for running flows; it does not explore.
Sources: https://www.qawolf.com/pricing, https://www.qawolf.com/changelog/mapping-ai, https://github.com/qawolf/qawolf

### Meticulous
Records sessions (a script tag on local/staging/preview), tracks code coverage per flow, and replays sessions against base and head on each PR to diff visuals. Stores recorded network responses and storage with each session. Docs list a CLI, an MCP server and non-visual checks (a11y, network, React renders). No pricing published. Does not map the app; its "graph" is the set of recorded sessions.
Sources: https://www.meticulous.ai/, https://app.meticulous.ai/docs, https://app.meticulous.ai/docs/faq-and-troubleshooting

### Checksum
Always-on CI agent: generates Playwright tests in your repo and opens heal PRs (about 70% of failures auto-resolved, vendor claim). Priced per workflow maintained. No exploration map.
Source: https://checksum.ai/ (tiers from https://makerstack.co/reviews/checksum-review/)

### Momentic
Tests are YAML in the repo, run on Playwright/Appium. No Playwright exporter. Results export as JUnit/JSON/playwright-json. AI memory and step caches stay with Momentic (lock-in). "Mo" explore agent: brief plus running app, then findings with evidence. The CLI has an explore granularity option. No map/graph output documented. Free tier is usable.
Sources: https://momentic.ai/pricing, https://momentic.ai/docs/get-started/test-portability.md, https://momentic.ai/docs/get-started/how-momentic-works

### TestMu AI KaneAI / Kane CLI Exploration
The closest product to Ariadne's MAP. `kane-cli explore run --url <app>` crawls with 1 to 20 cloud browsers and keeps **one map per project** of:
- screens, with their controls (buttons, forms, menus, inputs) and states (e.g. a form before and after a validation error);
- flows (incoming and outgoing links), auto-grouped into business areas;
- per-run tags of Entry/New/Changed, and per-flow working/changed/broken status.

Safety: a `read_only` policy blocks POST/PUT/PATCH/DELETE and destructive buttons, and `--deny` blocks named controls. Limits: 1 h, 400 actions or 800 model calls per run. Each screen gets axe-core a11y, console, network and broken-link checks. Gaps for Ariadne:
- No documented export or API for the map; it is viewed with `kane-cli explore view` / dashboard.
- No per-role or per-viewport mapping described.
- Login handled by a manual "Add Sign-in" step (Clerk compatibility unconfirmed).
- No complexity metrics.
- No bounding boxes or selectors exposed (unconfirmed).

Only the Max plan ($179/agent/mo annual) includes it, with 3 exploration sessions per licence. Kane CLI is Apache-2.0, but exploration runs on TestMu cloud.
Sources: https://www.testmuai.com/kane-exploration/, https://www.testmuai.com/blog/kane-cli-exploration/, https://cdn.jsdelivr.net/gh/lambdatest/kane-cli@main/README.md, https://www.testmuai.com/pricing/

### Testim (Tricentis)
AI-assisted authoring and smart locators. Tricentis's agentic features live in Tosca/qTest (enterprise). Free Community tier per third party. No mapping.
Sources: https://www.testim.io/, https://bug0.com/knowledge-base/testim-pricing

### Autify Nexus / Genesis
Nexus exports editable Playwright and can run on-prem. Genesis turns requirements into test cases and Playwright; Autify webinar material says an agent explores the site to collect locators. No exposed map.
Sources: https://autify.com/products/autify-nexus, https://testguild.com/ai-playwright-autify/

### Applitools Autonomous
"Full website test" = list of URLs from sitemap.xml (or robots.txt), screenshot per page, visual baseline diff. A "URL list test" is the fallback. It is page inventory, not a state graph: no actions, no SPA states. Marketing says "crawls", but the docs say sitemap-based. On-prem/private cloud on upper tiers.
Sources: https://applitools.com/platform-pricing/, https://applitools.com/docs/autonomous/authoring-a-test/full-website-test

### mabl
Active Coverage (launched 2026-04-23): agentic authoring, healing and execution loop. "Application Summaries" are built from test activity; visibility/export not documented. Older "link-crawler" generates tests over reachable paths. Hosted MCP only (local MCP deprecated 2026-05-18). Custom pricing.
Sources: https://www.mabl.com/pricing, https://www.mabl.com/blog/introducing-active-coverage-agentic-software-testing, https://docs.mabl.com/docs/mabl-mcp/mabl-mcp-overview.md

### Functionize
Now marketed as "Studio": NL to test, self-healing, MCP from coding agents. Homepage lists Free/$20/$100/Enterprise, which conflicts with older aggregator figures of $30k+/yr. No mapping or export described.
Source: https://www.functionize.com/

### ProdPerfect
Pivoted to mainframe/legacy-modernization testing (consulting engagements; maps workflows from source/JCL/logs; hands off Playwright). Not relevant to web-app mapping.
Source: https://prodperfect.com/

### Reflect (SmartBear)
No-code/NL recorder with credit-based tiers and prices via sales. No crawling or export mentioned.
Source: https://smartbear.com/product/reflect/pricing/

### Rainforest QA
No-code visual tests. "AI Test Planner automatically maps your app and suggests what to test". The output is a suggested regression-test list; no map is shown. Sales-only pricing.
Sources: https://www.rainforestqa.com/pricing, https://www.rainforestqa.com/

### Ghost Inspector
Recorder tests and monitoring with published pricing. Exports its own JSON and Selenium IDE formats; REST API. No crawling; AI features unconfirmed.
Sources: https://ghostinspector.com/pricing/, https://docs.ghostinspector.com/selenium-import-export, https://docs.ghostinspector.com/api/

### testRigor
Plain-English tests. Can generate tests from production-usage metadata via a JS library; MCP for Claude Code. Pricing page URL returned 404.
Source: https://testrigor.com/

### QA.tech
Crawls the app and builds a knowledge graph: blue page nodes and purple interaction nodes, including behind login with supplied credentials. Uses it for test generation. Exposure or export of the graph to customers not documented. Starter $89/mo includes API/MCP/CLI.
Sources: https://qa.tech/pricing.md, https://qa.tech/blog/knowledge-graphs-for-ai-agents.md

### Qodex.ai
API-level discovery and testing (OpenAPI/Postman/repo). Not a UI mapper.
Sources: https://docs.qodex.ai, https://g2.com/products/qodex-ai/reviews

## Implications for Ariadne

- **No viable buy for MAP.** Only two products build something like a state graph:
  - Kane Exploration: screens, controls, states and flows, re-explored per run.
  - QA.tech: a knowledge graph of pages and interactions.
  
  Neither documents a graph export or API, per-role or per-viewport crawls, bounding boxes, or selector-level control inventories. Both run only in the vendor cloud. Using either would leave Ariadne's map locked inside a UI we cannot query.
- **Nothing covers MEASURE, CHART or GUIDE.** No product computes UI complexity metrics (controls per screen, depth, steps per flow, text density). The nearest are per-screen axe-core/a11y and error checks (Kane) and visual diffs (Applitools, Meticulous). No product offers in-page "next control" guidance for end users; they are all QA tools.
- **DIFF is covered only at the visual or test level.** Applitools (page screenshots), Meticulous (PR replay diffs) and Kane (New/Changed screen tags) show what changed, not whether it got simpler or more complex.
- **Importable artefacts are tests, not graphs.** QA Wolf, Checksum, Autify and ProdPerfect emit Playwright code; Momentic emits YAML plus playwright-json results; Ghost Inspector emits JSON/Selenium. These could be inputs (flow definitions for "steps per key flow"), but we would have to rebuild the graph from them.
- **Worth a hands-on evaluation:** Kane Exploration (Max plan; 3 sessions) as a benchmark for MAP quality on flayr. Check first:
  - whether it can get past Clerk login;
  - whether `explore view` data can be pulled out (the NDJSON `--agent` output covers `run` only; nothing is documented for explore).
- **Lock-in and vendor-risk evidence:**
  - Octomind shut down in mid-2026, and every repo is archived.
  - ProdPerfect pivoted away from web E2E.
  - mabl dropped its local MCP for a hosted-only one.
  - Momentic keeps AI memory and caches server-side and has no exporter.

  Any vendor dependency in Ariadne's core graph is risky. Recommendation: **build MAP in-house** on open tooling (Playwright plus an accessibility-tree snapshot) with our own graph schema. Use commercial tools at most as comparison baselines.
