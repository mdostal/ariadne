# Digital adoption platforms and walkthrough libraries

This slice covers the GUIDE part of Ariadne, plus whatever DAPs do for MAP. It looks at commercial digital adoption platforms (DAPs), open-source tour and highlight libraries, recorded how-to tools, and AI in-app guidance. The questions: how is a tour authored (by hand, from a crawl, or by AI)? How does it target elements? Can code start a tour or highlight an arbitrary element at runtime? What do licence, cost and self-hosting look like?

Research date: 2026-11-16. Nothing was installed, signed up for or run. Labels used:
- **registry-checked**: GitHub REST API (`license.spdx_id`, `pushed_at`, `archived`, stars), the LICENSE file, npm registry `/latest`, and bundlephobia `api/size` (minified / gzip).
- **read**: vendor docs, changelogs or pricing pages, or third-party pages found by web search. Third-party pricing aggregators often disagree with each other; each figure below is labelled as vendor or third-party.
- **unconfirmed**: not verified.

Parts: M = MAP, Me = MEASURE, C = CHART, G = GUIDE, D = DIFF.

## Summary table

| Tool | What it does | Authoring | Programmatic API | Licence | Cost | Self-host | Parts covered | Verified how |
|---|---|---|---|---|---|---|---|---|
| WalkMe (SAP) | Enterprise DAP: Smart Walk-Thrus, launchers, analytics, SaaS discovery | Visual editor; AI help in the editor (Q3-26 release) | `WalkMeAPI.startFlowById(flowId, stepNodeId)`, `getFlows()`, `stopFlow()` (start an authored flow only) | Proprietary | Quote only (unconfirmed) | No (unconfirmed) | G, Me (partial) | read 2026-11-16 |
| Pendo Guides + Leo (ex-Agent Mode) | Product analytics + in-app guides; AI builds guides from a prompt | Visual Designer; Leo/AI generates guides from a prompt + URL | Web SDK can activate guides from code (docs point to "Public Functions"); exact signature unconfirmed | Proprietary | Unconfirmed | No | G, Me, C (analytics) | read 2026-11-16 |
| Appcues | Flows, checklists, banners; Appcues AI drafts experiences | Chrome-extension builder; AI from a prompt; MCP server "can build experiences" (Sep-26 changelog, docs not found) | `Appcues.show(flowId)`; Public API: list/publish/unpublish flows | Proprietary | Unconfirmed | No | G, Me (partial) | read 2026-11-16 |
| Userpilot | Flows, checklists, analytics | Chrome-extension builder | `userpilot.triggerById(contentId)`, `on('started'/'completed')` | Proprietary | Starter ~$249–299/mo, Growth ~$849/mo (third-party, conflicting) | No | G, Me | read 2026-11-16 |
| Chameleon | Tours, launchers, demos, automations | Chrome-extension builder | `chmln.show(id, {kind})`; REST Deliveries API (shows on next page load) | Proprietary | Unconfirmed | No | G | read 2026-11-16 |
| Whatfix (+ Mirror, ScreenSense, AI agents) | Enterprise DAP; Mirror = simulated app replicas for training | Editor; Quick Capture (AI step text, web, English only); Mirror Auto Flow Creation from captured screens; Authoring Agent from a prompt | Lifecycle callbacks (`_wfx_settings.onBeforeStart`...); no documented "start flow" JS call found | Proprietary | Quote (unconfirmed) | No (unconfirmed) | G, Me | read 2026-11-16 |
| Userlane | Enterprise DAP guides | Editor | Documented "Start a Guide with a JavaScript command" (signature not read) | Proprietary | Sales-led, no public tiers (third-party) | Unconfirmed | G | read 2026-11-16 |
| UserGuiding | SMB tours, checklists | No-code editor | "Triggering a guide via JavaScript" help article (signature not read) | Proprietary | From ~$174/mo (vendor blog; others list $89–$129) | No | G | read 2026-11-16 |
| Product Fruits (+ Elvin Copilot) | Tours + AI copilot that generates tours on the fly | Editor; Elvin generates dynamic tours, but admins must annotate elements first (early access) | Unconfirmed | Proprietary | ~$96–111/mo at 1.5k MAU; AI billed per conversation (third-party) | No | G | read 2026-11-16 |
| Intercom Product Tours | Tours inside the Intercom suite | Visual builder | `Intercom('startTour', id)` / `startTour(id)` in `@intercom/messenger-js-sdk`; no mobile web, no tours inside a series | Proprietary | Add-on, figures conflict (third-party) | No | G | read 2026-11-16 |
| Command AI (ex-CommandBar) → Amplitude Guides & Surveys | Nudges, tours, Copilot that "teaches users how a UI works and executes actions" | Editor + Nudge Autopilot | Amplitude G&S SDK API unconfirmed | Proprietary | Part of Amplitude (unconfirmed) | No | G, Me | read 2026-11-16 (acquired 2024-10-15, confirmed) |
| Tango | Records how-to guides; "Guide Me" overlay in the browser extension | Recorded from a user's clicks | None found | Proprietary | Pro ~$16–26/user/mo (third-party) | No | G (via extension) | read 2026-11-16 |
| Scribe | Records how-to guides (screenshots + text) | Recorded | None found | Proprietary | Pro ~$23/mo (third-party) | No | (docs only) | read 2026-11-16 |
| Guidde | AI-narrated video guides from a recording | Recorded + AI | None found | Proprietary | ~$19–29/creator/mo (third-party) | No | (docs only) | read 2026-11-16 |
| Supademo / Arcade | Interactive click-through demos built from captures | Recorded + AI copy | Embed only | Proprietary | ~$38–50/seat/mo (third-party) | No | — | read 2026-11-16 |
| Frigade (Engage + Assistant) | Tours/checklists SDK + AI assistant whose browser agent learns the product and builds on-demand tours | Code-first SDK + dashboard; AI-generated, "self-repairing" tours | React/JS SDK; Assist API (2026-09-08); MCP servers for Assistant (2026-09-30) and Engage (2026-10-09) | SDK **ELv2** (source-available, not OSI); service proprietary | Assist API ~$1k/mo (aggregator, unconfirmed) | No | M (internal), G | registry-checked + read 2026-11-16 |
| Usertour | OSS Appcues/Userflow alternative: tours, checklists, surveys | Visual builder | `usertour.js` SDK (method names unconfirmed) | MIT core + `LICENSE.enterprise` for `ee` dirs and plan-gating code | Free self-host; cloud unconfirmed | **Yes** (Docker) | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| Shepherd.js 16.0.0 | Tour/step library | Code | `new Tour()`, `addStep({attachTo:{element}})`, `start()` | **AGPL-3.0 + commercial** (LICENSE.md: commercial licence required for any revenue-generating company) | Commercial licence (shepherdjs.dev/pricing, not read) | n/a | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| Driver.js 1.14.0 | Highlight + tour library, vanilla TS | Code | `driver().highlight({element, popover})`, `drive()`, `setSteps()`, `moveTo()`; `element: string \| Element \| (() => Element)` | **MIT** | Free | n/a | G | registry-checked 2026-11-16 (types read from `packages/driver/src/types.ts`) |
| Intro.js 8.6.0 | Tour/hint library | Code / data attributes | `introJs().setOptions({steps}).start()` | **AGPL-3.0 + commercial** | Commercial licence | n/a | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| Reactour (`@reactour/tour` 3.8.0) | React tour | Code | `useTour()` → `setIsOpen`, `setSteps`; `selector` string | MIT | Free | n/a | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| React Joyride 3.2.0 | React tour | Code | Controlled `run`/`stepIndex`; `target` string or element | MIT | Free | n/a | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| Onborda 1.2.5 | Next.js tour (framer-motion) | Code | `useOnborda().startOnborda(tour)`; selector | MIT on npm; no GitHub licence detected | Free | n/a | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| NextStep.js 2.3.0 | Next.js/React tour (Onborda fork lineage) | Code | `useNextStep().startNextStep(tour)`; selector | MIT | Free | n/a | G | registry-checked 2026-11-16 (API names not re-read: unconfirmed) |
| Hopscotch 0.3.1 | Legacy tour lib (LinkedIn) | Code | `hopscotch.startTour()` | Apache-2.0 | Free | n/a | G | registry-checked 2026-11-16 (**archived**) |

Library maintenance and size (registry-checked 2026-11-16):

| Package | Stars | Last repo push | Last npm publish | min / gzip (bundlephobia) | Notes |
|---|---|---|---|---|---|
| driver.js | 27.1k | 2026-11-14 | 2026-11-13 | 47.1 / 15.2 kB | Repo moved from `kamranahmedse/driver.js` to `nilbuild/driver.js` |
| intro.js | 23.5k | 2026-11-12 | 2026-09-21 | 69.4 / 19.2 kB | AGPL |
| shepherd.js | 13.8k | 2026-11-16 | 2026-11-11 | 27.5 / 10.7 kB | AGPL + commercial; GitHub API reports `NOASSERTION`, npm reports `AGPL-3.0` |
| react-joyride | 7.9k | 2026-07-09 | 2026-07-09 | 75.3 / 25.6 kB | React only |
| @reactour/tour | 4.1k | 2026-05-19 | 2025-05-07 | 20.5 / 7.2 kB | React only; no npm release for 18 months |
| usertour | 2.3k | 2026-11-14 | 2026-11-11 (`usertour.js`) | 2.7 / 1.3 kB | Size is the async loader only |
| onborda | 1.4k | 2026-06-08 | 2024-12-22 | 7.0 / 2.3 kB (excl. peers) | Stale on npm |
| NextStep | 1.0k | 2026-07-20 | 2026-07-20 | 19.5 / 5.6 kB | Next.js/React |
| hopscotch | 4.2k | 2021-11-08 | 2022-06 | — | Archived |
| @frigade/react / @frigade/js | (FrigadeHQ/javascript, 78) | 2026-11-01 | 2026-11-03 | unpacked 933 kB / 309 kB | ELv2 |

## Per-tool notes

### WalkMe (SAP)
- Smart Walk-Thrus are authored in the WalkMe editor. Code can only start a flow that has already been authored: `startFlowById`, `getFlows`, `stopFlow` (https://developer.walkme.com/reference/smart-walkthrus).
- 2026 releases put AI into authoring and insights: Q1-26 (https://www.walkme.com/blog/q1-26-release/) and Q3-26 (https://www.walkme.com/blog/q3-26-release/). The May-2026 release added "Contextual AI Assistance" for SAP (third-party: savictech.com). "Discovery" means SaaS app/usage discovery (shadow IT), not UI-flow mapping (https://www.sap.com/events/sapphire/innovation-guide/business-transformation-management.html).
- Found no evidence that WalkMe generates Walk-Thrus by crawling an app. SAP separately announced a Joule "Screen Guide Agent" for Signavio (GA target Q1-2026; https://news.sap.com/2025/11/leanix-signavio-walkme-sap-transformation-excellence-summit/).

### Pendo Guides / Leo
- Guides are built in the Visual Designer. "Agent Mode" was renamed **Leo**, which builds guides from natural language (https://www.pendo.io/pendo-blog/meet-leo/). The older AI path takes a prompt, a starting URL and a tone, then "Auto Generate Guide" (https://adoptsupport.pendo.io/hc/en-us/articles/19411302272283).
- The Web SDK docs (https://web-sdk.pendo.io/) say guides can be activated programmatically through the SDK. The function list sits under "Public Functions" and was not read, so the exact signature (e.g. `pendo.showGuideById`) is unconfirmed.

### Appcues
- `Appcues.show("<flowId>")` (https://docs.appcues.com/how-to-use-javascript-api-to-launch-flows). Appcues AI drafts flows from a prompt (https://docs.appcues.com/using-the-appcues-app/create-an-experience-with-appcues-ai). The changelog mentions an "Appcues MCP Server" that can build experiences (https://feedback.appcues.com/changelog). Its docs were not found; unconfirmed.

### Userpilot
- `userpilot.triggerById(id)` plus "Trigger Manually" flows (https://docs.userpilot.com/developer/installation/SDK-APIs). Pricing comes only from third parties (produktly.com, capterra.com), which conflict.

### Chameleon
- `chmln.show(id, {kind: 'tour'|'demo'|'automation'})` (https://developers.chameleon.io/js/show-tour). The REST Deliveries API queues an experience for the user's next page load.

### Whatfix (Mirror, ScreenSense, AI agents)
- ScreenSense (Feb 2025) "perceives user interfaces like humans" and uses LLMs to generate robust CSS selectors (https://whatfix.com/ai/screensense/). Three AI agents launched Sep 2025; the Authoring Agent turns a prompt into Flows and pop-ups.
- Mirror Auto Flow Creation builds a Flow from a **captured** Mirror workflow (screens recorded by an author), not from a crawl. It is cloud only and has no branching (https://support.whatfix.com/mirror/docs/auto-flow-creation). Quick Capture Flows use AI for step text (https://support.whatfix.com/docs/what-are-quick-capture-flows).
- Flows start from User Actions or launchers. Found no documented JS "start flow" call (https://support.whatfix.com/docs/list-of-whatfix-functions.md).

### Userlane, UserGuiding
- Both are editor-authored, and both document starting a guide from JS (https://docs.userlane.com/docs/start-guide-with-javascript-command, https://help.userguiding.com/en/articles/3806547-triggering-a-guide-via-javascript). Signatures not read.

### Product Fruits (Elvin Copilot)
- Elvin "can generate interactive tours for end-users on the fly" (early access). It requires an admin to **annotate** the app element by element first: "dynamic guide generation is not possible without annotations" (https://help.productfruits.com/en/article/annotations). In other words, a hand-built element map stands in for a crawl.

### Intercom Product Tours
- `Intercom('startTour', id)`. The tour must be published with "Use tour everywhere" on. It does nothing on mobile web, and tours inside a series can't be started this way (https://www.npmjs.com/package/@intercom/messenger-js-sdk; community.intercom.com).

### Command AI → Amplitude
- Amplitude acquired Command AI (ex-CommandBar) on 2024-10-15 (https://amplitude.com/press/amplitude-acquires-command-ai, TechCrunch). Its Copilot "can teach users how a UI works and execute actions on their behalf". Nudges and tours now ship as Amplitude Guides & Surveys (https://amplitude.com/docs/guides-and-surveys). Whether the standalone Copilot still exists after the acquisition is unconfirmed.

### Tango, Scribe, Guidde, Supademo, Arcade
- All are recorded from a human's clicks. Tango's "Guide Me" overlays steps (a box around the target) in the browser extension on paid tiers (https://help.tango.ai/en/articles/7885279-what-does-the-guide-me-button-do). Scribe and Guidde output documents and video. Supademo and Arcade output captured click-through demos, not live-page guidance. None has a highlight API.

### Frigade
- Engage is a code-first tours/checklists SDK (`@frigade/react`, `@frigade/js`, ELv2). The Assistant's browser agent "explores and reasons about your application" (Show HN, 2025: https://hn.svelte.dev/item/44733892). It "works through your workflows, and maps how the pieces connect" (Assist API, 2026-09-08). It "discovers [Skills] on its own while it learns your product" and re-learns when the product changes (2026-07-08). It generates on-demand tours (https://frigade.com/updates). MCP servers: Assistant (2026-09-30), Engage (2026-10-09).
- The learned map is internal. No export of the graph or route was found.

### Usertour
- Self-hosted with `docker compose up -d`. Core is MIT; `ee`/enterprise dirs and plan-gating code fall under `LICENSE.enterprise` (https://github.com/usertour/usertour). Element-targeting method and SDK method names are unconfirmed.

### Libraries
- **Driver.js** (https://driverjs.com/docs/api, https://github.com/nilbuild/driver.js): MIT, framework-agnostic, actively released. Has a single-element `highlight()` that needs no tour. `DriveStep.element?: string | Element | (() => Element)`, so a resolver function can locate the element by role + accessible name at runtime. The source tree also has `headless.ts`, `hints.ts` and `checklist.ts`.
- **Shepherd.js** (https://github.com/shipshapecode/shepherd): `LICENSE.md` makes it dual AGPL-3.0/commercial and says a commercial licence is needed if "your company generates revenue", internal tools included. Not licence-safe without buying.
- **Intro.js** (https://github.com/usablica/intro.js, `license.md`): AGPL-3.0 or commercial (versions ≥ 2.0.0). Same problem.
- **Reactour, React Joyride, Onborda, NextStep**: MIT but React-bound. Reactour and Onborda are slow on npm. Onborda and NextStep target Next.js specifically.
- **Hopscotch**: Apache-2.0 but archived (LinkedInAttic). Don't use.

### Other AI guidance found (claims not verified)
- AgentsWalk: you give it a goal, it walks the web app and drafts the guide (AppSumo listing). Primer (YC F25): builds walkthroughs from existing videos and docs. Navattic Copilot: builds demos from captured screens. Told: AI tour builder (Product Hunt, 2026-03-12). Karumi: live AI demo agent. Source: web search 2026-11-16; vendor pages not read.

## Implications for Ariadne

1. **GUIDE highlight layer: wrap Driver.js.** It is MIT, so safe for a commercial product. It is vanilla TS with no framework dependency, so it works in flayr's Next.js and on any target app. It has a standalone `highlight({ element, popover })` for one-off agent pointing plus `drive()`/`setSteps()`/`moveTo()` for multi-step routes. Its `element` accepts a function, so Ariadne can pass its own resolver, e.g. `() => findByRoleAndName('button', 'Create post')` built from the graph's stored role, accessible name, CSS selector and bbox fallback chain. Driver.js never needs to understand role selectors. It is actively maintained (v1.14.0, 2026-11-13; 27k stars). Note the repo moved to `nilbuild/driver.js`. Fallback if React-native integration is preferred: React Joyride (MIT, but 25.6 kB gzip and React-only). **Avoid Shepherd.js and Intro.js**: both are AGPL plus a paid commercial licence. Shepherd's LICENSE.md explicitly requires the commercial licence for any revenue-generating company.
2. **Programmatic APIs on DAPs only start pre-authored content by ID** (`startFlowById`, `Appcues.show`, `chmln.show`, `triggerById`, `startTour`). None of the APIs read accepts "highlight this arbitrary element now". That kind of agent-driven, computed-route guidance can't be bought from WalkMe, Pendo, Appcues, Userpilot, Chameleon or Intercom. It needs a library like Driver.js.
3. **The claim "no DAP generates tours from a crawled map" is REFUTED as stated, but only by Frigade, and narrowly.** Frigade's assistant runs a browser agent that explores the app, "maps how the pieces connect", re-learns on change, and generates on-demand tours from the user's current state (frigade.com/updates 2026-07-08 and 2026-09-08; Show HN 2025). Newer small tools (AgentsWalk) make similar claims. The other DAPs build tours from a prompt (Pendo Leo, Appcues AI, Whatfix Authoring Agent), from author-captured screens (Whatfix Mirror, Tango, Scribe, Guidde, Supademo, Arcade), or from a hand-annotated element map (Product Fruits Elvin). WalkMe's "discovery" is SaaS-app discovery, not UI mapping. **What still holds:** no product found exposes the crawled map as an open, exportable state graph with per-control role, name, selector and bbox. None offers route computation from the current screen to a goal, MEASURE/CHART per screen state, or a DIFF between crawls. None is self-hostable except Usertour, which has no AI or crawl.
4. **Frigade is the closest competitor and the one to benchmark.** It is closed SaaS, its SDK is ELv2, and pricing is unconfirmed (~$1k/mo per one aggregator). Ariadne's differentiators are the open graph artifact, MCP route queries over that graph, DIFF across releases, and self-hosting. Usertour (MIT core, Docker) is a possible authoring and delivery shell for hand-written tours, but it is not required for GUIDE.
