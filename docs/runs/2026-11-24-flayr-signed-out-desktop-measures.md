# flayr.social signed out, desktop: measures (2026-11-24, PANT-1388)

This is a small validation run of Measure on live data, not a full map. It has a crawl budget of
40 states, depth 2 and 480 s (it stopped on time with 33 states and 298 edges). The contrast pass
covered the 12 shallowest states, in light (`twilight`) and dark (`flare`). The host load was
3 to 11 at each check before a step (limit 30). One browser, the flayr config's politeness (1 s between actions), and mutating requests aborted
by the request guards.

Reproduce (as run on main; the last command is now `ariadne digest`. Since 2026-12-01 the contrast
pass revisits states by entry URL only, inside the crawl safety layers (D13), so states a click
opened are skipped and its numbers can differ from the ones below):

```sh
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop --max-states 40 --max-depth 2 --time-limit 480
npx tsx src/cli.ts contrast --config configs/flayr-signed-out.json runs/<id> --max-states 12
npx tsx src/cli.ts digest --config configs/flayr-signed-out.json runs/<id> --top 15
```

What this run showed:

- **The theme switch works.** `localStorage.theme` applied `twilight` and `flare` on 11 of 12
  states. `/developers` renders without a theme class on `<html>`, so it is reported as
  `theme-not-applied` in both themes rather than as a pass.
- **Light mode is where contrast fails.** `/pricing` has 35 failures in light and 14 in dark.
  The content pages (`/privacy`, `/terms`, `/security`, `/testimonials`, case studies) have
  11 to 18 failures in light and 1 in dark.
- **Home (`/`) scores the same in both themes (8 failures).** Its hero and card stack use fixed
  colours. Most of its failures are cards in the scroll-driven stack ("03 / Systemize it",
  "Workflow Mode") that are partly faded at the audit's scroll position. Read those as "scrolled
  to top", not as a design bug as such (see docs/measures.md, Motion).
- **`/sign-in` shows as a dead end because it captured zero controls.** The Clerk widget did not
  render in the crawl, so this is a capture gap to look at with the signed-in work on
  dev.flayr.social, not a UX finding.
- **"learn Post Studio" was not found:** `/help/features/post-studio` is deeper than this
  depth-2 budget. The flow will resolve on a full crawl.
- **Typing-field rule fixed from this run.** Home's required "Paste your shop or website" box
  first counted as typing on the way to `/pricing`. Flows now count untyped required fields only
  where the path uses that form.

## Measures: flayr / signed-out / desktop

- Snapshot: `flayr-signed-out-desktop-20261124T085553Z`
- Screens (states): 33; heavy: **15** (score >= 55 or a measure over its threshold)
- Flows: 3; found: 2; long: **0**
- Dead ends: 1
- Contrast themes: light, dark
- Weights: controls=3, controlsAboveFold=1, words=2, sections=1, fields=2, requiredFields=1, depth=1, modals=1, linksOut=0.5, contrastFailures=2

### Top 15 screens by complexity score

| # | Score | Route | Title / dialog | Controls (fold) | Words | Sections | Fields (req) | Depth | Modals | Links out | Contrast light | Contrast dark | Top contributors | Heavy |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 53 | `/` | Flayr — Your Social Signal | 109 (28) | 2281 | 50 | 2 (1) | 1 | 0 | 16 | 8 | 8 | controls 13.3, words 10.9, contrastFailures 10.5 | **yes**: controls 109 >= 100; words 2281 >= 1500; contrastFailures 16 >= 10 |
| 2 | 51.1 | `/` | Flayr — Your Social Signal | 104 (28) | 2251 | 50 | 2 (1) | 0 | 0 | 16 | 8 | 8 | controls 13.1, words 10.9, contrastFailures 10.5 | **yes**: controls 104 >= 100; words 2251 >= 1500; contrastFailures 16 >= 10 |
| 3 | 43.5 | `/docs/ai-assistants` | Use Flayr in ChatGPT, Claude and Gemini \| Flayr | 102 (16) | 3722 | 32 | 0 (0) | 2 | 0 | 9 | n/a | n/a | controls 15.1, words 13.8, sections 6.4 | **yes**: controls 102 >= 100; words 3722 >= 1500 |
| 4 | 42.3 | `/pricing` | Pricing \| Flayr | 49 (16) | 1925 | 25 | 0 (0) | 1 | 0 | 1 | 35 | 14 | contrastFailures 12.5, words 10.5, controls 9.3 | **yes**: words 1925 >= 1500; contrastFailures 49 >= 10 |
| 5 | 40.1 | `/roadmap` | Roadmap \| Flayr | 79 (22) | 1602 | 73 | 0 (0) | 2 | 0 | 2 | n/a | n/a | controls 13.6, words 11.6, sections 7.2 | **yes**: words 1602 >= 1500 |
| 6 | 39.9 | `/partners` | Partner program \| Flayr | 47 (14) | 579 | 17 | 9 (0) | 2 | 0 | 1 | n/a | n/a | controls 10.5, fields 9.6, words 7.9 |  |
| 7 | 36.4 | `/case-studies/print-daily-queue` | A 3D-print channel that posts itself, every day — Flayr case study \|  | 34 (14) | 1026 | 15 | 0 (0) | 1 | 0 | 2 | 18 | 1 | contrastFailures 10.9, words 8.7, controls 7.5 | **yes**: contrastFailures 19 >= 10 |
| 8 | 36 | `/help` | Help center \| Flayr | 66 (28) | 841 | 24 | 0 (0) | 2 | 0 | 2 | n/a | n/a | controls 12.6, words 9.3, sections 6.0 |  |
| 9 | 35.9 | `/privacy` | Privacy Policy \| Flayr | 30 (13) | 971 | 16 | 0 (0) | 1 | 0 | 6 | 15 | 1 | contrastFailures 10.5, words 8.5, controls 6.9 | **yes**: contrastFailures 16 >= 10 |
| 10 | 35.1 | `/pricing` | Pricing \| Flayr | 46 (16) | 1816 | 23 | 0 (0) | 2 | 0 | 1 | n/a | n/a | words 12.0, controls 10.4, sections 5.9 | **yes**: words 1816 >= 1500 |
| 11 | 34.5 | `/ai-setup` | AI setup \| Flayr | 44 (16) | 388 | 7 | 1 (0) | 1 | 0 | 3 | 12 | 1 | contrastFailures 10.0, controls 8.8, words 5.4 | **yes**: contrastFailures 13 >= 10 |
| 12 | 34.3 | `/pricing` | Pricing \| Flayr | 50 (5) | 2058 | 25 | 0 (0) | 2 | 0 | 1 | n/a | n/a | words 12.4, controls 10.9, sections 6.1 | **yes**: words 2058 >= 1500 |
| 13 | 32.5 | `/help/features/developer-api` | API, webhooks and MCP — Flayr help center \| Flayr | 76 (31) | 390 | 12 | 0 (0) | 2 | 0 | 1 | n/a | n/a | controls 13.4, words 6.3, sections 4.8 |  |
| 14 | 32.2 | `/case-studies/pantheon-launch` | Launching Pantheon: turning long-form videos into a month of clips — F | 35 (14) | 1362 | 15 | 0 (0) | 2 | 0 | 3 | n/a | n/a | words 11.1, controls 8.8, sections 5.2 |  |
| 15 | 31.1 | `/testimonials` | How we use flayr ourselves \| Flayr | 33 (17) | 401 | 5 | 0 (0) | 1 | 0 | 2 | 15 | 1 | contrastFailures 10.5, controls 7.3, words 5.5 | **yes**: contrastFailures 16 >= 10 |

### Flows

| Flow | Found | Steps | Clicks | Typing fields | Screens | Branches | Dead ends | Long | Path |
|---|---|---|---|---|---|---|---|---|---|
| see pricing | yes | 1 | 1 | 0 | 2 | 11 | 1 |  | click link "Pricing" |
| start sign-up from pricing | yes | 2 | 2 | 0 | 2 | 23 | 1 |  | click link "Pricing" → click link "Sign up free" (not pressed) |
| learn Post Studio | no | 0 | 0 | 0 | 0 | 0 | 0 |  | goal not reachable |

### Dead ends (explored, no way forward but Back)

- `/sign-in` Flayr — Your Social Signal (`b4866ef6e251d0e2`)

### Contrast

- Audit status per theme: light:ok=11, dark:ok=11, light:theme-not-applied=1, dark:theme-not-applied=1

| Theme | Route | Element | Fg | Bg | WCAG ratio (needs) | APCA Lc |
|---|---|---|---|---|---|---|
| light | `/` | `.border-orange-500\/25` | #301d06 | #160c08 | 1.19 (4.5) | 0 |
| dark | `/` | `.border-orange-500\/25` | #301d06 | #160c08 | 1.19 (4.5) | 0 |
| light | `/` | `.border-orange-500\/25` | #301d06 | #160c08 | 1.19 (4.5) | 0 |
| dark | `/` | `.border-orange-500\/25` | #301d06 | #160c08 | 1.19 (4.5) | 0 |
| light | `/` | `.text-\[\#d6b2a5\].mt-8.tracking-\[0\.2em\]` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| light | `/` | `.text-\[\#d6b2a5\].md\:text-\[1\.05rem\].max-w-2xl` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| dark | `/` | `.text-\[\#d6b2a5\].mt-8.tracking-\[0\.2em\]` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| dark | `/` | `.text-\[\#d6b2a5\].md\:text-\[1\.05rem\].max-w-2xl` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| light | `/` | `.text-\[\#d6b2a5\].mt-8.tracking-\[0\.2em\]` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| light | `/` | `.text-\[\#d6b2a5\].md\:text-\[1\.05rem\].max-w-2xl` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| dark | `/` | `.text-\[\#d6b2a5\].mt-8.tracking-\[0\.2em\]` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| dark | `/` | `.text-\[\#d6b2a5\].md\:text-\[1\.05rem\].max-w-2xl` | #2a2320 | #130b08 | 1.26 (4.5) | 0 |
| light | `/` | `.bg-\[\#45180d\] > .tracking-\[-0\.045em\].md\:text-5xl.text` | #302e2c | #130b08 | 1.43 (3) | 0 |
| dark | `/` | `.bg-\[\#45180d\] > .tracking-\[-0\.045em\].md\:text-5xl.text` | #302e2c | #130b08 | 1.43 (3) | 0 |
| light | `/` | `.bg-\[\#45180d\] > .tracking-\[-0\.045em\].md\:text-5xl.text` | #302e2c | #130b08 | 1.43 (3) | 0 |
