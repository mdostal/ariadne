# flayr: what to simplify first (signed-out validation run, 2026-11-24)

Generated 2026-11-24T10:10:57.707Z by Ariadne (`ariadne report`). Steps count from each run's start screen; risky final controls are mapped, never pressed.

- Validation of the report pipeline on a signed-out flayr.social crawl (40 states, depth 2, 480 s). The six main flows need the signed-in dev crawls, which are blocked: dev sign-up asks for a Clerk testing token (CLERK_SECRET_KEY, sk_test_) and the paid user needs E2E_DEV_TIER_KEY.
- Observed medians come from PostHog later; this column is empty until then.

## Runs

| Run | Role | Viewport | Screens | Flows found | Snapshot |
|---|---|---|---|---|---|
| signed-out | signed-out | desktop | 40 | 1/3 | `flayr-signed-out-desktop-20261124T100034Z` |

## Flows that most need simplifying

Priority = typical steps (shortest if none) + heaviest screen score ÷ 20, worst run; unreachable flows first. Observed median comes from PostHog later.

| # | Flow | Epic | Priority | Run | Shortest | Typical | Observed median | Heaviest screen |
|---|---|---|---|---|---|---|---|---|
| 1 | learn Post Studio | — | — | signed-out | not reached: goal not reachable | — | not yet | — |
| 2 | start sign-up from pricing | — | — | signed-out | not reached: final action /get started\|sign up\|start free\|try/ not found on state e3fc37545a1b14c5 | — | not yet | — |
| 3 | see pricing | — | 4.4 | signed-out | 2 | 2 | not yet | `/` 47 |

### Paths

- **see pricing** (signed-out): shortest click link "AI setup" → click link "Sign up free"; typical click link "AI setup" → click link "Sign up free"

## Screens that most need simplifying

Priority = score × (1 + 0.25 × main flows through the screen).

| # | Screen | Priority | Score | Controls | Words | Fields | On main flows | Epic |
|---|---|---|---|---|---|---|---|---|
| 1 | `/` Flayr — Your Social Signal | 61.6 | 49.3 (heavy) | 109 | 2281 | 2 | see pricing | — |
| 2 | `/pricing` Pricing \| Flayr | 44.9 | 35.9 (heavy) | 49 | 2012 | 0 | see pricing | — |
| 3 | `/docs/ai-assistants` Use Flayr in ChatGPT, Claude and Gemini \| Flayr | 43.5 | 43.5 (heavy) | 102 | 3722 | 0 | — | — |
| 4 | `/partners` Partner program \| Flayr | 39.9 | 39.9 | 47 | 579 | 9 | — | — |
| 5 | `/roadmap` Roadmap \| Flayr | 38.9 | 38.9 (heavy) | 79 | 1602 | 0 | — | — |
| 6 | `/help/features/connect-accounts` Connect social accounts — Flayr help center \| Flayr | 37.8 | 37.8 (heavy) | 115 | 790 | 0 | — | FFE-1637 |
| 7 | `/ai-setup` AI setup \| Flayr | 36.8 | 29.4 | 43 | 397 | 1 | see pricing | — |
| 8 | `/help` Help center \| Flayr | 36 | 36 | 66 | 841 | 0 | — | FFE-1637 |
| 9 | `/help/features/hook-studio` Hook Studio — Flayr help center \| Flayr | 35.5 | 35.5 | 81 | 755 | 0 | — | FFE-1637 |
| 10 | `/help/features/character-studio` Character Studio — Flayr help center \| Flayr | 34.3 | 34.3 | 80 | 510 | 0 | — | FFE-1637 |
| 11 | `/help/features/campaign-builder` Campaign builder — Flayr help center \| Flayr | 34.1 | 34.1 | 77 | 615 | 0 | — | FFE-1637 |
| 12 | `/help/features/chat` Chat — Flayr help center \| Flayr | 33.9 | 33.9 | 79 | 493 | 0 | — | FFE-1637 |
| 13 | `/help/features/voice-studio` Voice studio — Flayr help center \| Flayr | 33.9 | 33.9 | 80 | 526 | 0 | — | FFE-1637 |
| 14 | `/help/features/library` Library — Flayr help center \| Flayr | 33.7 | 33.7 | 79 | 449 | 0 | — | FFE-1637 |
| 15 | `/help/features/embers` Embers — Flayr help center \| Flayr | 33 | 33 | 79 | 545 | 0 | — | FFE-1637 |

## By epic

### FFE-1637 · Navigation clean-up

No flows.

| # | Screen | Priority | Score | Controls | Words | Fields | On main flows | Epic |
|---|---|---|---|---|---|---|---|---|
| 1 | `/help/features/connect-accounts` Connect social accounts — Flayr help center \| Flayr | 37.8 | 37.8 (heavy) | 115 | 790 | 0 | — | FFE-1637 |
| 2 | `/help` Help center \| Flayr | 36 | 36 | 66 | 841 | 0 | — | FFE-1637 |
| 3 | `/help/features/hook-studio` Hook Studio — Flayr help center \| Flayr | 35.5 | 35.5 | 81 | 755 | 0 | — | FFE-1637 |
| 4 | `/help/features/character-studio` Character Studio — Flayr help center \| Flayr | 34.3 | 34.3 | 80 | 510 | 0 | — | FFE-1637 |
| 5 | `/help/features/campaign-builder` Campaign builder — Flayr help center \| Flayr | 34.1 | 34.1 | 77 | 615 | 0 | — | FFE-1637 |

### FFE-1631 · Ads clean-up

No flows.

No screens.

### FFE-1640 · Studio clean-up

No flows.

No screens.
