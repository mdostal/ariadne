# Changelog

Ariadne follows [semantic versioning](https://semver.org/). Before 1.0, a minor version can change
the CLI or the snapshot format; the change is listed here.

## Unreleased

### Added

- **`npx @mdostal/ariadne crawl <url>`** (PANT-5031). Ariadne is packaged for npm as `@mdostal/ariadne`, and `crawl`
  takes a URL with no config file: it downloads Chromium when it is missing, crawls signed out with the safe
  defaults and writes a static chart. When a Linux library Chromium needs is missing, it names the library and the
  install command. `crawl --max-load N` sets the load ceiling for one crawl (0 skips the wait). `ariadne judge`'s optional checkout now lives in `<ARIADNE_HOME>/deps/dostal-tools/`;
  run `scripts/dostal-tools.sh` again if you use it.

### Fixed

- **README and site say what the code does.** One quickstart, starting with `npm run demo`; `digest` is named as
  the command behind the 0-100 score; parity's Next.js App Router limit, the opt-in production sign-in and the
  redesign figures that did not improve are stated. The README opens with the demo's chart.
- **`finalAction` no longer reports "not found" for a control the state lists** (PANT-4395). The digest
  and the guide matched it only against recorded edge labels, so a control the crawl mapped but recorded
  no edge for, or a name-anchored pattern like `^publish$` (the label is `click button "Publish"`), left
  the flow with no step count. They now match the click label or the control's name, as the result probe
  does, and fall back to the state's visible, enabled controls. A `goal` flow prefers a goal state that
  carries the control. When nothing matches, the reason names the regex, the state and its route, and the
  controls the state lists (or says the match is disabled or hidden).

### Added

- **`ariadne check` flags generated-page tells from live style facts** (PANT-4994, docs/quality.md,
  "Generated-page tells"). The collector adds an optional `tells` block to each state in
  `quality-facts.json` (Q2 stays schema 1): counts and up to 20 boxes per tell, plus easing variable
  names that are used but never defined. Six decisive checks: `eyebrow`, `gradient-text`, `side-tab`,
  `transition-all`, `ease-in`, `undefined-ease-var`. Two judge-confirms checks: `mono-label`,
  `nested-card`. Facts without `tells` count each check as undecided (`tells`). Live `rules_version`
  is now 1.2.0. Written from the tells' descriptions; no Impeccable code is vendored.

- **`ariadne motion offer` (beta)** (D24, motion-grading S8, docs/motion-offer.md). The command reads a stored
  run or crawl set and the pinned public motion catalogue. It writes `motion-offer.json` (Q8, schema 1, mode
  0600) beside each member's `graph.json` and changes nothing else. Every catalogue kind gets one status:
  `detected` (from a named stored field, such as `Control.role=button` or `Control.groupId`, or a
  `tools-judge.json` `catalogueKind`), `not-seen`, or `ask-the-person`. With `contrast.json`, solid or outline
  buttons follow its ActionFill; without it, both are offered. Each offered kind gets N options
  (`--per-kind`, 1 to 50, default 10). They are ranked by your own
  `<ARIADNE_HOME>/scenarios/motion/house-defaults.yaml` (the only preselected options), then picks elsewhere,
  panel means, liveliness and catalogue order. `--kinds` replaces the offered set. When the judge's
  dostal-tools checkout is there, its motion-transitions entries are listed apart with "spotted here: n"
  (names from the checkout; `loadMotion` now also returns `names`, an additive change). Without the checkout,
  the offer says why. The command is offline, with no browser and no clock in its output, and it writes no
  preferences. It also defines Q7 `motion-picks.json` (types, a strict reader and a self-checked writer) for
  the offer page, and `readMotionCataloguePin`.
- **`ariadne judge` gains the CTA check and catalogue kinds** (D24, motion-grading S9, docs/judge.md). The
  dostal-tools pin moves to `e787555` (motion-transitions 0.1.5 plus the CTA check). `tools-judge.json` (J1, still
  schema 1) gains two optional fields: `catalogueKind` on each motion option, from the package's catalogue, and a
  `cta` part. The cta part runs the CTA check in graph mode on each member's own `graph.json` (no browser, never a
  URL), with `--primary` built from `contrast.json`'s primary-styled actions when they exist (a 0600 file under
  `TMPDIR`, removed afterwards), and keeps per screen only each flagged action's name and hint (hints cut at 600
  characters). Any tool failure, and any cta text the scrub cannot clean (the part is then failed with, e.g., `hint
  text could not be cleaned`), is recorded in the part and leaves the exit code at 0; `--no-cta` skips it. `ariadne
  summarize` adds "Calls to action (suggestions)" after the motion options and cites `measures.json`'s primary-action
  counts (PANT-3229) rather than measuring them again, printing their routes by the J1 path rule. Older files without
  `cta` are still read; a `cta` part of another shape (a status other than checked, skipped or failed, a text field
  that is not a string) is refused, and broken CTA output fails the part instead of being coerced. J1 privacy: a path
  (cta and motion) is scrubbed per segment, e-mail addresses and the sign-in address are redacted in any letter case
  and with the @ in any encoded form (`%40`, `%2540`, `&#64;`, `&#x40;`, `&commat;`, fullwidth), which the writer's
  check and `findings-format.ts` know too, a spawned tool gets only an allow-list of the environment (no
  `CLERK_SECRET_KEY`, `GITHUB_TOKEN` or other secret), and a tool's failure `reason` keeps only the error's own line;
  it and the CTA tool's note have every path cut to its last part. The pin's script paths must be non-empty, relative
  paths in `/` form. Hints quote page text, from which Ariadne removes only e-mail addresses and the sign-in address
  (docs/judge.md).
- **Motion catalogue pin** (D24, motion grading, beta): `configs/motion-catalogue.json` pins the public
  dostal-tools motion catalogue (tag `motion-catalogue-v1`), `scripts/motion-catalogue.sh` fetches it into
  `<ARIADNE_HOME>/deps/motion-catalogue/<commit>`, and `catalogue.json` and `budget.json` are vendored as test fixtures
  (MIT, THIRD_PARTY_NOTICES.md). `src/motion/catalogue.ts` reads them strictly. The UI motion guard's `motionBudget`
  now returns `{ rule, message }` with budget.json rule ids (its messages are unchanged), and a test checks that
  budget.json equals its limits and that every option's budget label holds.
- **Edges not recorded** (PANT-4394): an explored state with no edge of any kind that still links to
  another page of the app (another path or query, or another hash route `#/...`), or that sits in a crawl
  which logged unreachable states, is no longer called a dead end. Its edges were lost, not missing.
  `ariadne digest` lists it under its own "edges not recorded" section in `measures.md`, as
  `edgesNotRecorded[]` and `screens[].edgesNotRecorded` in `measures.json`; `connectivity.deadEnd` is
  'n/a' for it and the UI graph view no longer marks it as a dead end. A state whose only exits are
  buttons without an `href` still reads as a dead end.
- **Contrast coverage** (PANT-4396): `contrast.json` records `coverage` (per theme, states audited
  out of every state of the snapshot, and the failures over them). `ariadne contrast`, the
  Contrast section of `measures.md` and the `ariadne diff` table print it next to the failure count,
  and the diff adds a caveat when a side left screens unaudited. States reached only by a click
  (`no-entry-url`) are still skipped; replaying their path is the `fr-contrast-replay` story.
- **`ariadne judge`** (D23, docs/judge.md): the dostal-tools UI judge. It runs dostal-tools'
  prelaunch-compliance-check (the R1-R20 and E1-E10 legal items plus axe accessibility, from its stable
  `result-v1` JSON) and the `@dostal/motion-transitions` motion audit over the stored graph. The audit gives the
  missing high-craft transitions per screen, ranked by impact; they are options, not failures. Both are written to
  `tools-judge.json` (J1), and `ariadne summarize` shows them after the dead clicks. dostal-tools-internal is pinned
  by commit in `configs/dostal-tools.json` and fetched by `scripts/dostal-tools.sh`. No code is copied in, and a
  missing checkout skips the part. `ariadne summarize` also accepts a run folder now.
- **UI-law measures** (PANT-3229) for the "seven UI/UX laws" checklist, reported in `ariadne
  digest`, not scored. Thresholds are `measure.laws`. Rules: docs/measures.md "UI laws".
  - Primary-action count (Von Restorff): the contrast pass now takes one viewport screenshot per
    state and theme (`contrast.uiLaws`, default true) and the boxes of the actions in it. An action
    whose solid fill is at least `primaryMinRatio` (3:1) against its surround is primary. Each
    screen gets the count and how far the top one stands out. More than `primaryActionsTarget` (1)
    is flagged.
  - Colour share (60-30-10): the top three colours of the same screenshot with their shares, and
    the accent share (coloured clusters beyond the top two). Over `accentMaxShare` (15%) is flagged.
  - Progress on long flows (Zeigarnik): the collector records a visible progress bar
    (`stepMarkers.progressbar`) and step list (`stepMarkers.stepList`). A flow with more than
    `progressMinSteps` (3) steps is flagged when a step shows neither, nor "step N of M" text.
  - Shown in `measures.json` (`screens[].uiLaws`, `flows[].progress`), `measures.md` (a UI laws
    table, a Progress column and a summary line) and SQLite (`screen_measures.ui_laws_json`,
    `ui_law_flags_json`, `flow_measures.progress_json`, `progress_flagged`). Old snapshots and
    contrast reports give `null` or `unknown`, never a flag.
- Motion grading (beta, D22): the Q5 check id `motion-transition-all` and the optional probe field
  `computed_transitions` (computed `transition-property` paired with `transition-duration`), plus
  the lab pages `/v2/motion/transition-all` and `/v2/motion/transition-explicit`. The rule flags a
  hover or focus control that transitions `all`; its source is the Vercel Web Interface Guidelines
  (MIT). It stays outside the score, `findings.json`, triage and gates. Rules: docs/graph-schema.md.
- **Looks different** in `ariadne diff` (PANT-3584, D19 amended): for screens in both snapshots
  that got more complex or simpler (or every matched screen with `diff.pixels.scope: "all"`), the
  diff compares the two runs' own stored screenshots with odiff and reports the changed-pixel
  percentage per screen in a "Looks different" table, with a diff image in the new run's
  `pixel-diff/` (mode 0600). Viewport, width or capture-kind mismatches are reported as not
  comparable and height changes as resized. Report only: not in the score, the headline or
  `--fail-on-notable`. New config `diff.pixels` (`enabled`, `scope`, `threshold`, `minPercent`) and
  flag `--no-pixels`. New dependency `odiff-bin` 4.5.1 (MIT). Rules: docs/diff.md "Looks different".
- **Result goals** for key flows (`measure.flows[].goal.result`): a flow can now end on a result
  that changes neither the route nor the page's structure, such as a camera preview starting, an
  `aria-live` status line, an `aria-pressed` toggle, a toast or a same-page `#quickstart` anchor.
  Signals: `selector`, `text`, `role` (+ `name`), `liveRegion`, `attribute` and `urlHash`, plus
  `timeoutMs`. A route goal and a result goal combine (route first). After a crawl that ends by
  itself, the crawler replays each such flow, presses its `finalAction` with every safety layer in
  force, waits for the signal and writes `results.json`. Each flow gets a status: `reached`,
  `result-timeout`, `final-action-not-found`, `blocked-by-safety` (a risky control, or a press that
  sent a write `blockMutatingRequests` refused), `not-reached`, `not-probed` or `route-only`. Steps
  count the press. Press-to-result (`resultMs`) and start-to-result (`timeToResultMs`) feed the long
  flow thresholds (new default `resultMs` 3000). They show in `measures.md` (a "Result goals"
  table, which also lists every flow that is not measurable), `measures.json`, the `flow_measures`
  table, `scores.json` (`results`) and the chart. Configs without `result` behave as before; their
  flows report `resultStatus: "route-only"`. Rules: docs/measures.md "Result goals".

  ```json
  { "name": "check the camera", "goal": { "route": "^/camera", "result": { "selector": "video.preview", "timeoutMs": 8000 } }, "finalAction": "start preview" }
  ```
- `fakeMediaDevices` (crawl config, default false): launch Chromium with a fake camera and
  microphone, granted without a prompt, so camera and microphone flows work in a headless crawl and
  their result goals can be measured. Part of `configHash` only when true.

### UI quality passes: the product half (epic ui-quality-passes)

- **Phone and tablet layouts** for the App graph, State detail, States table, Flows table, Viewport
  compare and Flow detail, from the mobile addendum: one scroll owner per page, cards built from one
  table render, a "View options" disclosure with the legend kept in view, sort as a select, 44 px
  targets at 720 px and under or on a coarse pointer, a full-screen screenshot viewer on State
  detail (Close, Escape, focus return, previous and next), lazy cropped step thumbnails on Flow
  detail. App overview, Set, Features and Suggestions fit their chrome on a phone too.
- **Performance**: the States table pages by `page` (200 rows; HTML at 5,000 states down from
  89.7 MB to 5.8 MB); read caches checked by `fstat` (zero bytes hashed on a warm read; the home
  listing 9.6 s to about 10 ms on 5,000 states); one graph parse per snapshot behind the
  screenshot route; the App graph keeps its layout in the browser by graph hash, and inferred edges
  stay out of the layout. Lossy WebP was tested and not shipped (masked fields stop reading as
  exactly #FF00FF).
- **Accessibility**: forced-colours support, a focus style on every control type, reduced motion
  stops every owner-picked motion, focus returns to the control used after a reload, and a light or
  dark switch runs no colour transition.
- **Chart viewer and guide card**: a neutral "digest score (uncalibrated)" ramp, 0.75 rem text, 44 px
  targets, no animation under reduced motion; the guide card fits a 320 px screen, has a 44x44 Stop
  with its own focus outline and no longer covers the controls below its target.
- **Smaller fixes**: "Measure this snapshot" in place of a CLI sentence, a route-level error panel,
  per-page titles, one shared SnapshotTabs, Download CSV exports every page, a job with an unknown
  error code no longer breaks its page, desktop first screens show the table, graph and overview.
- **Checks**: every known-failure file is cleared; phone and tablet full-page captures keep touch
  emulation; check 9 understands fixed chrome with reserved room; the guide-card axe check scans
  the card only.
- **Motion on the new pieces** (2026-12-21): the hover and pressed colours the polish pass added
  (linked cards, the go-to button, sort buttons, view switches, card links, explain toggles) fade over
  120 ms where a fine pointer hovers instead of jumping, and a solid button's ink press fades with its
  squash (measured as snaps with a frozen-clock probe). The mobile shell (card-table rows, View
  options) stays still, as the mobile addendum says. The State detail viewer opens on the owner's soft
  spring (its picture grows from 95 % over 520 ms; buttons keep their size); reduced motion opens it
  at once.
- **The judged grade, finished**: both builds judged at the same keys on desktop and phone. Phone: 18
  cells better, 2 worse, 36 the same (counted findings 35 to 23, blockers 14 to 5); desktop: 4 better,
  2 worse, 41 the same. `docs/ui-quality/grade-before-after.md`, `scorecard-final.md`; the remaining
  findings are triage items t-063 to t-069.
- **Spend ledger**: `ledger.ts correct <session> <worst calls>` reprices a session that was settled
  whole at the worst case from its measured tokens (a `corrected` line, plus the cut-off calls at the
  worst case as `<session>-worst`). The two grade sessions cut short by a host pause went from USD
  46.20 to 10.48 on the ledger.

### Motion (pass 1 of 3, picked with a 30-persona motion panel)

- Review UI: motion is no longer banned outright; it lives in one file, `ui/app/motion.css`, held to a
  budget by `test/ui-motion-guard.test.ts` (transitions of transform, opacity, colours and shadows only;
  at most 320 ms; at most 4 px of travel; scale within 0.95-1.05; hover effects behind
  `(hover: hover)`; nothing travels under reduced motion). The guard proves it catches each breach.
- Review UI: a list row that is a link draws the thread down its leading edge on hover, a screenshot
  thumbnail rises 3 px and says "Open state", buttons give a little while pressed, and tabs and links
  change colour over 120 ms.
- Site: a picture opens in a viewer on the page, grown from its thumbnail, instead of loading the raw
  image and leaving the story (arrow keys, swipe, Esc; ctrl/cmd-click and "Open original" still open
  the file). Pictures rise with a "View larger" label; case and doc cards draw the thread down their
  edge; prose links draw a thread underline; buttons give when pressed; a page load that takes more than
  120 ms shows a thin thread line along the top.
- Pass 2, from the panel's notes on pass 1:
  - the case and doc card lift now moves instead of snapping (a site rule overrode the kit's transition),
    and doc cards no longer also draw the link underline;
  - the theme wipe is 420 ms on the shared ease-out curve (was 560 ms; 28 of 29 found it slow);
  - the viewer's flight from a far or small thumbnail is capped (a quarter of the window's short side,
    0.6 scale) and fades in, its arrows are stronger, and "View larger" is always shown on touch screens;
  - review UI: the row hover thread is half strength so it never reads as the current-row marker,
    "Open state" is always shown on touch screens, a tab that is not current shows a faint thread
    underline on hover, and the button hover tint is stronger.
- Pass 3, from the panel's notes on pass 2:
  - the viewer's flight from a far thumbnail is capped nearer 125 px and the picture is opaque a quarter
    of the way in (a 225 px flight still ghosted over the page);
  - links and cards draw their thread in the same 220 ms; the "View larger" label is a little larger;
    a pressed solid button darkens instead of lightening;
  - review UI: the hover thread on rows and tabs is a solid 2 px line, thinner than the 3 px current
    marker (half-strength rose fell short of 3:1), and the "Open state" label is a smaller chip.
- After pass 3 (panel mean 6.58, 7.44, 7.55 over the three passes): the theme wipe is 320 ms and the
  first click from "auto" goes to the theme opposite the system's, so it always changes what you see
  (a step that changes only the setting changes at once, with no wipe); the review UI row thread draws
  in 140 ms.
- The owner's picks (pass 4). The owner judged the five option sets and agreed with the panel on cards
  (thread edge) and thumbnails (lift and label), and chose against it on the rest:
  - site: solid buttons bounce (a 2 px hop on a spring, a squash when pressed; panel 3.1 of 10), outline
    buttons fill with a colour sweep and a light press, a picture opens in the viewer on a soft spring
    (panel 3.6 of 10), and a doc or case card's title becomes the page heading (cross-document View
    Transitions), with the thread line still showing during a slow load;
  - review UI: the same bounce and fill sweep on buttons, and a thumbnail of a long page pans to its
    bottom while the pointer rests on it (panel 3.5 of 10);
  - the motion guard allows each pick by name (`MOTION_PREFERENCES`), with who picked it, when, and
    what the panel thought; the same finding anywhere else is still a break of the budget.

### Site

- A case studies page (`/cases/`), linked from the header, the footer and the home page. A case is
  published only when its work is merged; every number on a card is looked up by figure id in the
  case's numbers file, with its source, or the build stops. Ariadne on its own review UI is the first.
- Light motion from the dostal-tools motion kit, each with a still end state and none under reduced
  motion: the new theme spreads from the theme button; the hero's "before your users do" decodes once;
  the story and case tiles roll from their before value to their after value when they come into view;
  the "Features lost: 0" tiles draw a check. Screen readers get the final values throughout.
- On phones (430 px and narrower) the header shows the logo mark without the word, so the four nav
  items and the theme button fit.
- Twenty-one more case studies, the tool overhauls released on 2026-12-18 (Consus, Minerva, Gig Radar, Rolodex, Auriga,
  Heimdall, Coin Finder, Fama, Mnemosyne, Portunus, Human Review, video-utils, Cleanup Tools, Dostal
  Tools, Mercatus Liber, DT Forge, model-forge, Drone Hub, MapStack US, Allergy Locator and Medical
  Study Tracker). `/cases/` is now an index of cards; each case has its own page at `/cases/<id>/` with
  its before/after screenshots (fictional data only), its numbers file and the crawl metrics and panel
  scores those numbers cite.
- A case's before/after screens sit in a depth carousel (Previous/Next buttons, arrow keys on the
  focused strip, a flat scrolling row under reduced motion). A failure count that reaches 0 draws a
  check. Sections that start below the fold rise in once.
- Every effect, the logo fold and smooth scrolling also stop under `<html data-motion="reduce">`.
- Breadcrumbs and previous/next links on case pages, per-case titles and descriptions, `og:locale`
  and `twitter:image:alt`, and a "More tools" link in the footer.

## 0.3.1 (2026-12-17)

Verified on a clean machine: a fresh clone in a sandbox with no host folders, running the README quick
start as written, both typechecks, the whole unit suite, the site build and its links, and the review UI.

### Changed

- Node 24 or later is required (was 22.5). CI runs on Node 24 only, in three parallel shards.

### Fixed

- **Result goals after a session-limit stop** (PANT-4393): a crawl the session limit or the chunk state cap
  ended (`interrupted`, resumable) reported every `goal.result` flow `not-probed`, and the kit's `pass.sh`
  always passes `--session-limit`. The probe now runs on the graph that session left; only a stop request, a
  refusal or an error skip it, and the crawl log says why.

- `ariadne --help`, `-h` and `ariadne help` print the usage on stdout and exit 0 (they exited 2).
  `ariadne <command> --help` and `ariadne help <command>` print that command's usage; they were an
  "Unknown option '--help'" error.
- The test suite on a machine without `/pantheon`, where the host root is `<repo>/.scratch/host`:
  - scripts written under the root are CommonJS again: `scripts/env.sh` ends the package scope with a
    `package.json` of `{}` at a root inside the repository;
  - the spend ledger accepts a file that its git worktree ignores (it refused any file in a worktree).
- Tests that start a child with a minimal environment pass `ARIADNE_HOST_ROOT` on, so a root set by
  hand is the child's root too.
- The site reads its version from `package.json`.
- The measure-job register lock is told apart by its inode and a random token, not the inode alone.
  On ext4 a freed inode is reused at once, so a process could remove a lock another process had just
  taken.
- The browser no longer writes a font cache to `~/.cache`: it gets its own `XDG_CACHE_HOME` under the
  temp folder unless the caller set one. `scripts/env.sh` now sets `XDG_CACHE_HOME` to
  `<root>/cache/xdg` when it is unset.
- The confined path check no longer fails when a folder on the path is removed while it is being
  resolved; it keeps walking up. A dangling or looping link is still refused.
- The flayr judge tests are skipped, with the reason, on a machine without ImageMagick 7 at
  `/usr/bin/magick`, which the flayr tiler needs.
- The flayr judge test file builds no fixture images when ImageMagick 7 is missing; its setup step
  drew them even though every suite in it was skipped (#30).

## 0.3.0 (2026-12-16): first public release

Ariadne is now open source under the MIT licence.

### A brand, and a UI that Ariadne redesigned by measuring itself

Three passes of the same loop:

1. Crawl Ariadne's own UI at 1440, 720 and 390 px and score it.
2. Draw three designs and let a simulated panel of 30 judges pick one.
3. Build the winner.
4. Measure again with the same crawl and check parity.

The story, with every number and its source, is at <https://mdostal.github.io/ariadne/story/>.

- **Brand.**
  - A logo: an A with a thread that loops through it and ends in a node, plus a 2.8 s "fold"
    animation that shows the final frame under reduced motion.
  - One brand colour, Rose Madder (#932c66 light, #e48dbf dark).
  - `tokens.css`: Jost, Source Sans 3 and Source Code Pro (self-hosted, OFL), a 4 px grid, and
    light and dark values for every colour.
- **Shell and home.**
  - An inbox of what needs attention, grouped by severity, each item ending in its action.
  - Three tabs: Inbox, Sets and Jobs.
  - Go to (Ctrl/Cmd K) jumps to any set, snapshot, graph or job.
- **Data views.**
  - Every view opens on a one-sentence verdict and the worst few items; the full tables stay one
    click away at the same URLs.
  - Download CSV, copy link and copy finding.
  - The change since the previous crawl.
- **Phone, split pane and zoom.**
  - One shell for every width: a top bar on desktop, a bottom bar from 421 to 760 px, and a
    labelled header at phone width.
  - List rows open sheets that dock beside the list on wide screens and are dialogs on small ones.
  - 24 px targets (44 px on touch), and no sideways scroll at 390, 720 or 200 % zoom.

Measured with the same crawl, from before pass 1 to after pass 3 (1440 / 720 / 390):

- Heavy states: 20 / 20 / 19 → 1 / 1 / 1
- States wider than the screen: 12 / 20 / 66 → 0 / 0 / 0
- Undersized targets: 594 / 566 / 528 → 0 / 0 / 0
- Features lost: 0

### UI quality passes

- Judged screenshots:
  - "visual users" grade stored screenshots against a rubric from a persona's point of view, next
    to the deterministic checks
  - this uses [SimMan](https://github.com/firefly-events/simman) and is optional
- Eleven deterministic checks:
  - overflow, target size, small text, geometry, gestures, lazy content and more
  - keyboard specs and accessibility-tree snapshots
  - reduced-motion and forced-colours modes
- A UI sandbox: `scripts/ui-sandbox.sh` serves a seeded copy of the UI behind a network stub.
- Performance budgets:
  - paginated states, a graph-layout cache, read caches and lossy WebP screenshots
  - all held to `scripts/perf/budgets.json`

### New commands

- `ariadne parity scan|register|check` checks a redesign for lost features: from the source and
  from a live control inventory, with every retirement named ([docs/parity.md](docs/parity.md)).
- `ariadne forecast` gives the scores a planned change should lead to, then checks the new crawl
  against them ([docs/forecast.md](docs/forecast.md)).
- `npm run demo` crawls a bundled sample app, scores it and builds the chart. It is the quickest
  way to try Ariadne.

### Also since 0.2.0

- Signed-in crawls of a pinned preview deployment ([docs/pinned-crawls.md](docs/pinned-crawls.md),
  [docs/auth.md](docs/auth.md)), including a WebSocket relay with a frame allowlist.
- The release diff, `ariadne diff` ([docs/diff.md](docs/diff.md)).
- In-crawl quality facts: overflow, target size, small text and isolated axe
  ([docs/quality.md](docs/quality.md)).
- Crawl hardening: a dead or stuck page ends the step, not the session; queue waits, sign-in
  retries and robots outages are handled.
- A project site on GitHub Pages: <https://mdostal.github.io/ariadne/>.

### Fixes

- Node 26: undici's `Agent` is looked up at run time, so the WebSocket relay works on Node 26.
- The killed-browser relay test is skipped off Linux.

### For contributors

- The test and dev tooling no longer assumes the maintainer's host: `ARIADNE_HOST_ROOT` picks
  where tests write (default `.scratch/host` in your checkout).
- CI runs both typechecks and the unit suite on GitHub Actions, on Node 22 and 24
  ([docs/contributing-tests.md](docs/contributing-tests.md)).
- The old project README is now [docs/reference.md](docs/reference.md).

## 0.2.0 (2026-12-02)

UI complexity scoring:

- Every viewport is crawled as a crawl set, with resumable full-mode chunks, a queue and jobs.
- Leaf measures per state and flow, with two flow-time engines (KLM/Fitts and Cogulator).
- Flow suggestions and live priorities.
- The Next.js review UI.

## 0.1.0 (2026-11-24)

The first working loop:

- the Playwright crawler and its state-graph model
- screen and flow measures, with contrast in light and dark
- the chart viewer
- the guide API, its client and the MCP server
