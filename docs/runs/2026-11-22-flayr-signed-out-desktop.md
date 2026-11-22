## flayr / signed-out / desktop (1440x900)

- Snapshot: `flayr-signed-out-desktop-20261122T165210Z`
- Start URL: https://flayr.social/
- App version: vercel:dpl_71J1zMmb3AtkrVKJnPtQx2hEqrYD
- Started: 2026-11-22T16:52:10.284Z; finished: 2026-11-22T17:52:31.431Z; elapsed 1800s
- Status: **budget-exhausted** (time limit 1800s)
- Budget: maxStates=150, maxDepth=5, timeLimitSec=1800, perRouteCap=6, maxActionsPerState=60, maxSelectOptions=2

| Metric | Count |
|---|---|
| States (screens + modals/menus/tabs) | 115 |
| States fully explored | 34 |
| Distinct routes | 79 |
| States with an open dialog | 1 |
| Max discovery depth from start | 3 |
| Controls recorded (all states) | 6849 |
| Edges | 1042 |
| Edges performed | 191 |
| Edges inferred from a known link target | 649 |
| Edges mapped but never pressed (risky) | 202 |
|   of which form-submit | 3 |
|   of which destructive | 84 |
|   of which outbound | 95 |
|   of which robots | 18 |
|   of which excluded | 2 |
| Edges not followed (budget) | 39 |
| Actions performed | 382 |
| Actions failed | 48 |
| Replays | 29 |
| Unreachable states | 2 |
| Near-duplicate merges | 6 |
| Requests blocked (analytics, mutations) | 2423 |

### Top 20 heaviest screens by control count

| # | Route | Title / dialog | Controls | Visible | Folded | Hidden | Risky | Discovery depth | State |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `/help/features/connect-accounts` | Connect social accounts — Flayr help center \| Flayr | 281 | 39 | 79 | 163 | 6 | 3 | `8fb9132c34a089ac` |
| 2 | `/help/features` | Feature library — Flayr help center \| Flayr | 237 | 40 | 196 | 1 | 6 | 3 | `56eb2d055cc5c5c3` |
| 3 | `/help/features/inbox` | Inbox — Flayr help center \| Flayr | 131 | 35 | 47 | 49 | 6 | 2 | `1c5fc8c1bc0a4b84` |
| 4 | `/help/features/inbox` | Inbox — Flayr help center \| Flayr | 131 | 35 | 61 | 35 | 6 | 3 | `346e96bfc1fc598b` |
| 5 | `/help/features/connect-mcp` | Connect over MCP — Flayr help center \| Flayr | 129 | 28 | 100 | 1 | 7 | 3 | `1e2e1203ca6c87d5` |
| 6 | `/help/features/connect-ai-agent` | Connect your AI agent — Flayr help center \| Flayr | 128 | 28 | 99 | 1 | 10 | 3 | `bfdeb180fdd90761` |
| 7 | `/help/features/workflows` | Workflows — Flayr help center \| Flayr | 121 | 33 | 49 | 39 | 4 | 2 | `2cf236f40560de26` |
| 8 | `/help/features/use-the-api` | Use the API — Flayr help center \| Flayr | 120 | 36 | 83 | 1 | 9 | 3 | `835738670ba272bc` |
| 9 | `/docs/ai-assistants` | Use Flayr in ChatGPT, Claude and Gemini \| Flayr | 119 | 17 | 85 | 17 | 10 | 2 | `374596632ccf8a22` |
| 10 | `/docs/ai-assistants` | Use Flayr in ChatGPT, Claude and Gemini \| Flayr | 119 | 6 | 96 | 17 | 10 | 3 | `478a4b71d4518a4f` |
| 11 | `/docs/ai-assistants` | Use Flayr in ChatGPT, Claude and Gemini \| Flayr | 118 | 16 | 85 | 17 | 10 | 3 | `b1d1513770306c7c` |
| 12 | `/help/features/connect-n8n` | Connect n8n — Flayr help center \| Flayr | 117 | 37 | 79 | 1 | 6 | 3 | `82197ab0cc3c8919` |
| 13 | `/help/features/embers` | Embers — Flayr help center \| Flayr | 115 | 29 | 50 | 36 | 6 | 2 | `2fba7b2f58066c13` |
| 14 | `/help/features/library` | Library — Flayr help center \| Flayr | 114 | 36 | 43 | 35 | 6 | 2 | `0a91e9c6c97bf166` |
| 15 | `/help/features/library` | Library — Flayr help center \| Flayr | 114 | 21 | 68 | 25 | 6 | 3 | `764ba2f503aba546` |
| 16 | `/` | Flayr — Your Social Signal | 110 | 28 | 81 | 1 | 28 | 1 | `e574f7a565e65866` |
| 17 | `/help/features/chat` | Chat — Flayr help center \| Flayr | 105 | 32 | 47 | 26 | 8 | 2 | `5612ea74e9a6dae9` |
| 18 | `/help/features/chat` | Chat — Flayr help center \| Flayr | 105 | 17 | 77 | 11 | 8 | 3 | `2e24d9c4faa08597` |
| 19 | `/help/features/voice-studio` | Voice studio — Flayr help center \| Flayr | 105 | 33 | 47 | 25 | 6 | 2 | `37363df4986a2952` |
| 20 | `/help/features/voice-studio` | Voice studio — Flayr help center \| Flayr | 105 | 33 | 59 | 13 | 6 | 3 | `e48db08d15e433c7` |

### Timings and storage

Set `flayr-signed-out-set-20261122T165210Z`, member `desktop`, robots.txt 200 (honoured).

| Measure | Value |
|---|---|
| Sessions (invocations that ran this member) | 3 (sessions 1, 2, 3 in the [README schedule table](README.md#manual-schedule-until-the-2a-queue)) |
| elapsedSec (crawl time, load pauses excluded) | 1800 |
| Session wall time, sum (s, approx.) | 2136 |
| Load pauses (waits / paused s, approx.) | 1 / 336 |
| actionsPerformed | 382 |
| States | 115 |
| Sec per state (elapsedSec / states) | 15.65 |
| screenshotSec total / per state | 84.7 / 0.74 |
| checkpointSec total / per state | 0.65 / 0.01 |
| robots.disallowedHits | 0 |
| Blocked edges by kind | destructive 84, outbound 95, form-submit 3, session 0, download 0, robots 18, excluded 2 |
| Blocked requests | 2423 |
| Screenshots (states with an image) | 107 of 115 |
| `du -sb screens/` (bytes) | 80241481 (76.5 MiB) |
