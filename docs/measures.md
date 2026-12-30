# Measures: `ariadne digest` (PANT-1388, D13)

`ariadne digest` reads a snapshot (`graph.json`) and, optionally, a contrast report
(`contrast.json`). It writes `measures.json`, adds the measures tables to `graph.sqlite`, and prints
a markdown digest. The code is `src/digest.ts` (definitions), `src/contrast.ts` (the contrast pass)
and `src/digest-out.ts` (markdown and SQLite). Every number below is a config value
(`measure.*`, `contrast.*` in `src/config.ts`), not a constant. Override them per target in
`configs/*.json`.

This is not `ariadne measure`. On main this command had that name; since the merge into
`ui-complexity-scoring`, `ariadne measure` is the leaf-based measure of [measure.md](measure.md)
(`scores.json`, scored at read time), and this one is `ariadne digest`. Its config key is still
`measure`, and its output is still `measures.json`.

The contrast pass (`ariadne contrast`) loads the target again, so it runs inside the crawl safety
layers: every page is the probe browser's (D13, and [Contrast pass](#contrast-pass) below). The
digest itself starts no browser.

```sh
# 1. Crawl (as before)
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop
# 2. Contrast: revisit each state by its entry URL in each theme and run axe (read-only, polite, resumable, takes the crawl lock)
npx tsx src/cli.ts contrast --config configs/flayr-signed-out.json runs/<snapshot-id> [--max-states 50] [--session-limit 500]
# 3. Digest: pure computation, no browser. Picks up runs/<id>/contrast.json if present (or --contrast <file>).
npx tsx src/cli.ts digest --config configs/flayr-signed-out.json runs/<snapshot-id> --md docs/runs/<date>-measures.md
```

## Per screen

A *screen* is a state in the graph. A modal, an open menu or a selected tab is its own state, so
each one is measured on its own.

| Measure | Definition |
|---|---|
| `controls` | Interactive controls that are rendered (`visibility` `visible` or `folded`). Hidden controls (collapsed sections, closed menus) are reported as `controlsHidden` and not scored. |
| `controlsAboveFold` | Controls in the first viewport (`visibility: visible`). |
| `words` | Words of visible body text: `innerText` tokens that contain a letter or digit. Snapshots taken before PANT-1388 have no word count; for those it is `textLength / 6` and `wordsEstimated` is true. |
| `sections` | Visible landmarks and sectioning elements (`header`, `nav`, `main`, `aside`, `footer`, `section`, `article`, `form` and their ARIA roles), or the number of visible h2/h3 headings if that is larger. `null` for older snapshots, and then left out of the score. |
| `fields` / `requiredFields` / `optionalFields` | Rendered form fields (roles textbox, searchbox, combobox, listbox, checkbox, radio, switch, slider, spinbutton). Required means the `required` attribute or `aria-required="true"`. |
| `depth` | BFS clicks from the start state. |
| `modals` | Open modal dialogs on this state (`modalsOpen`), plus distinct states one action away that open a further dialog (`modalsReachable`). |
| `linksOut` | Rendered controls that leave the app: risk `outbound`, or an http(s) link to an origin other than the start URL and `safety.allowedOrigins`. |
| `contrast` / `contrastFailures` | Failing elements per theme from the contrast pass (axe `color-contrast`, WCAG 2 AA). The score uses the sum over the audited themes. `null` when no theme was audited for the state, and then left out of the score. |
| `deadEnd` | See Dead ends below. Reported, not scored. |
| `genericCtas` | Visible buttons and links whose whole label is a generic call to action ("Learn more", "Get started"). Each comes with its selector, whether it looks primary, and a suggested direction. See Generic CTA labels below. Reported, not scored. |
| `edgesNotRecorded` | Why the state's missing edges are no evidence of a dead end, or null. See Dead ends below. |

### Complexity score

Each measure *x* is squashed to 0..1 with its own scale *s*:

    n = x / (x + s)        (n = 0.5 when x equals its scale; it approaches 1 but never reaches it)

The score is the weighted mean, times 100:

    score = 100 · Σ wₖ·nₖ / Σ wₖ        over the measures that are present

- A measure that is missing for a screen (no contrast audit, no section count) is left out of both
  sums. The score stays on the same 0..100 scale instead of being pulled down by a fake zero.
- A weight of 0 drops a measure.
- Each screen keeps its `terms`: value, weight, scale, normalized and the **points** it adds. The
  points add up to the score, so "why is this screen heavy" is always answerable. The markdown
  digest lists the top three contributors per screen.

Why this shape: a raw weighted sum would let one runaway measure (a 277-control help page) swamp
everything else. Squashing keeps each measure's influence bounded by its weight. The scale says
where "a lot" starts for that measure, which is easier to tune than a raw coefficient.

**Default weights and scales**, and why:

| Measure | Weight | Scale | Why |
|---|---|---|---|
| controls | 3 | 60 | The strongest single signal of how much a screen asks of you. Half credit at 60 controls: flayr's home page has about 100 to 136. |
| controlsAboveFold | 1 | 25 | First-impression load. Weighted low because it overlaps `controls`. |
| words | 2 | 600 | Reading load. 600 words is about 2 to 3 minutes of reading. |
| sections | 1 | 8 | How many separate things the screen is about. |
| fields | 2 | 6 | Every field is work. Six fields is a typical sign-up form. |
| requiredFields | 1 | 4 | Extra cost on top of `fields` for those you cannot skip. |
| depth | 1 | 3 | How far from the entry: three clicks in is already hard to find again. |
| modals | 1 | 2 | Layers on top of the page. |
| linksOut | 0.5 | 10 | Exits from the app. Weighted low because they matter for flow, not reading. |
| contrastFailures | 2 | 5 | Each failure is a barrier for some readers, so it weighs like fields. |

### Heavy screens

A screen is **heavy** when its score reaches `measure.thresholds.screen.score` (default 55), or
any listed measure reaches its threshold. The defaults are controls 100, controlsAboveFold 40,
words 1500, fields 12 and contrastFailures 10. `heavyReasons` says which one fired.

## Per flow

A flow is configured in `measure.flows` and resolved against the graph:

- `goal` (StateMatch): the shortest path (fewest edges) from `start` (default: the depth-0
  state), passing through each `via` in order. Or
- `steps`: edge-label regexes followed in order from `start`.
- `finalAction` (optional): a regex for the control on the last state that completes the flow but
  is never pressed (for example "Get started" or "Publish"). It counts as a step and shows as
  `(not pressed)`. It matches the click label (`click button "Publish"`) or the control's
  accessible name, the same way the result probe matches it. An edge for it is used when the crawl
  recorded one; otherwise a visible, enabled control the state lists is enough. With `goal`, a goal
  state that has the control is preferred over a nearer one without it. When nothing matches, the
  reason names the regex, the state and its route, and the controls the state lists (or says the
  match is disabled or hidden).

A StateMatch is `{ id?, route?, title?, heading?, dialog? }`. The regexes are case-insensitive,
`id` is exact, and `dialog: ""` means "no dialog open". Paths use edges with a known target:
performed ones, and links whose target state is known (inferred).

| Measure | Definition |
|---|---|
| `steps` | Edges on the path, plus the final action. |
| `clicks` | Steps that are clicks. |
| `typingFields` | Distinct fields typed on the path, plus required, rendered text-entry fields (textbox, searchbox, spinbutton) the path leaves empty on states where it uses a form: it types there, or its step out of that state (or the final action) is a form submit. These are fields the user must fill to get through. A required field in some other form on the page (a newsletter box on the way to /pricing) does not count. |
| `screens` | Distinct routes on the path. A modal or tab on the same route is not a new screen. |
| `branches` | For each state on the path (the last one only when there is a final action), the distinct onward targets other than the next step and itself, summed. These are the chances to wander off. |
| `deadEnds` | Dead-end states on the path (other than the last one), plus dead ends one step off the path. |

A flow that cannot be resolved reports `found: false` and a `reason`, such as "goal not
reachable", "step 2 /checkout/ not found from state …" or "final action /publish/ not found".

**Long flows:** a flow is long when any measure reaches `measure.thresholds.flow.*`. The defaults
are steps 10, clicks 10, typingFields 8, screens 6 and, for flows with a result goal, resultMs 3000
(`timeToResultMs` has no default).

### Result goals

Some results change neither the route nor the page's structure: a button that starts a camera
preview, a mic meter, an echo test, "Run full check", an "Install" link that jumps to `#quickstart`,
a toast, a status line in an `aria-live` region. The crawl records no edge for such a press, so a
`goal.route` flow can count the press but cannot see what it did. A **result goal** says
what "done" looks like instead, and Ariadne presses the final action to check it:

```json
{
  "measure": {
    "flows": [
      { "name": "check the camera", "goal": { "route": "^/camera", "result": { "selector": "video.preview", "timeoutMs": 8000 } }, "finalAction": "start preview" },
      { "name": "run the full check", "goal": { "route": "^/assistant", "result": { "liveRegion": true } }, "finalAction": "run full check" },
      { "name": "mute the mic", "goal": { "result": { "attribute": { "selector": "#mute", "name": "aria-pressed", "value": "^true$" } } }, "finalAction": "^mute$" },
      { "name": "install", "goal": { "result": { "urlHash": "^#quickstart$" } }, "finalAction": "^install$" }
    ],
    "thresholds": { "flow": { "steps": 6, "resultMs": 2000, "timeToResultMs": 8000 } }
  }
}
```

`goal.result` takes at least one signal; the first that fires after the press wins:

| Signal | Fires when |
|---|---|
| `selector` | An element matching this CSS selector becomes visible. One that was already visible before the press does not count. |
| `text` | This regex matches more of the page's visible text, or of a live region's text, than before the press. |
| `role` (+ `name`) | One more element with this ARIA role (and accessible name regex) is exposed than before. |
| `liveRegion: true` | An `aria-live` (polite or assertive), `role=status`, `role=alert`, `role=log` or `<output>` region announces new, non-empty text. |
| `attribute` | `{ selector, name, value }`: a matching element's attribute (or, when it has none by that name, its DOM property, such as `video.readyState`) starts to match the `value` regex. |
| `urlHash` | `location.hash` matches this regex and differs from before the press. |

**Camera and microphone.** A headless Chromium has no camera or microphone, so a "Start preview"
or "Listen" button only shows its error. Set `"fakeMediaDevices": true` (top level of the crawl
config, default false) to launch it with a fake camera and microphone it grants without a prompt
(`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`). The flag is part of
`configHash` only when true. Pick a signal that only success gives (the video's `readyState`
property, a "Stop preview" button), not the status line, which also announces the error.

`timeoutMs` (100 to 120000, default 10000) is how long to wait after the press. A `goal` can
combine a route and a result (route first, then result on that screen); a `goal` with only
`result` is reached on the start state. `finalAction` is matched against the edge label
(`click button "Start preview"`) or the control's accessible name, among the visible, enabled
controls of the goal screen. Without `finalAction` nothing is pressed and the result is awaited on
the goal screen as loaded.

**When it runs.** After a crawl session that ends by itself (the frontier is empty or a budget is
spent) or by its own limit (`--session-limit`, the chunk state cap: the snapshot is `interrupted`,
resumable, and the probe runs on the graph crawled so far), the crawler replays each result flow
on the graph it crawled: the start state, then the same shortest path the digest measures, then the
press, with every safety layer of the crawl in force. It writes `results.json` next to
`graph.json`. `ariadne digest`, `ariadne measure` (`scores.json`, field `results`) and the chart
read it. Nothing is added to the graph. Changing a result goal does not change `configHash`, but
the outcome of an older probe is not used for a changed flow (it is matched by name and a hash of
start, via, goal and finalAction): re-crawl to probe it.

**Safety.** The final action is judged like any control: a risky one (destructive or action
patterns, form submits, outbound, session) is not pressed, and the flow is `blocked-by-safety`
(`safety.allowPatterns` can allow it). A link to an excluded route or one robots.txt disallows is
not followed either. A press that sends a write `safety.blockMutatingRequests` refuses (outside
`safety.mutatingAllowPatterns`) makes the flow `blocked-by-safety`, even if a signal fired: it is
never silently passed. Refused analytics requests and beacons are listed, not counted.

**Status** (`resultStatus` on every flow; `result.status`):

| Status | Meaning |
|---|---|
| `reached` | The final action was pressed and a signal fired. The flow is found. |
| `result-timeout` | Pressed; no signal within `timeoutMs`. |
| `final-action-not-found` | No visible, enabled control on the goal screen matches `finalAction` (or it could not be pressed). |
| `blocked-by-safety` | Not pressed (risky), or its press sent a refused write. |
| `not-reached` | The route part is not in the graph, or its replay failed. |
| `not-probed` | No `results.json`, or none for this version of the flow (the crawl was stopped by a cancel, a signal or a refusal, or ran before the goal was added; the crawl log says why). |
| `route-only` | The flow has no result goal: measured from the graph as before. |

Every flow with a result goal stays in the digest whatever its status: one that is not `reached`
is `found: false` with `reason` `result <status>: <why>`, and the markdown digest lists it under
"Result goals" and counts it as "not measurable".

**Measures.** `steps` (and `clicks`) count the final press as a step, like a `finalAction` edge.
`result.resultMs` is press to signal; `result.timeToResultMs` is flow start (loading the start
screen) to signal, without Ariadne's polite pauses (`politeness.actionDelayMs`) but with its settle
waits after each step (network idle, then a stable page), so compare it between passes of the same
config rather than read it as a stopwatch. Both are in ms, polled every 50 ms. Both feed
`measure.thresholds.flow` (`resultMs`, `timeToResultMs`), so a slow result makes a flow long like a
long route does.

### Generic CTA labels

`genericCtas` counts the buttons and links on a screen whose whole visible label is a generic call
to action, such as "Learn more" or "Get started". A label like that does not tell a person what the
action does or what they get. Each one is listed with a suggested direction: name the outcome,
for example "Create your free account". The count is reported and is not part of the score.

**What is checked.** Controls with role `button` or `link`, plus any `<button>` or `<a>` element,
whatever role it was given. Other controls (fields, tabs, menu items) are not checked.

**Matching.** The control's accessible name must match a list entry as a whole: "Get started" is
flagged, "Get started with a template" is not. Case, repeated spaces and trailing punctuation or
symbols are ignored, so "SIGN UP!", "Learn more →" and "Continue…" match. Leading punctuation is
kept. Plain in-app verbs (Save, Next, Cancel, Close) are not in the list and are not flagged.

Default list: Get started, Learn more, Sign up, Submit, Click here, Contact us, Book a call,
Join now, View pricing, Read more, Continue.

**Hidden and offscreen controls are ignored.** A control is skipped when its `visibility` is
`hidden` (not rendered, `display:none`, `visibility:hidden`, `aria-hidden`), or when its box is
offscreen: 1px wide or high or less (a visually-hidden link), entirely left of or above the page
(a skip link parked at `left: -9999px`), or starting right of the viewport width (a slide parked
outside the carousel). A control below the fold still counts, because a person scrolls to it.

**Looks primary.** Each flag says whether the control is styled as the screen's main action. The
collector decides this in the page (`Control.primary`, buttons and links only). A control is
primary when any of these holds:

- a class, `data-variant` or `data-type` token is `primary` or `cta`, optionally with a
  `btn-`, `button-`, `bg-`, `is-` or `variant-` prefix or a `-btn`/`-button` suffix
  (`btn-primary`, `bg-primary`, `cta-button`). `text-primary` and `border-primary` only colour text
  or a border and do not count;
- its background is a gradient;
- its background is a mostly opaque colour that stands out from the background behind it: the
  summed RGB difference from the nearest opaque ancestor background (white when there is none) is at
  least 60. The browser's default grey button face is below that.

Snapshots taken before this field existed have no `primary`, and their flags say `null` ("not
known") instead of guessing.

**Configuring the list.** `measure.genericCtas` in the crawl config (the same file the digest
reads with `--config`) changes the list for a run. `labels` replaces the default list, `add`
adds labels to it and `drop` removes labels from it. Entries are matched with the same rules as
labels, so `"continue"` drops "Continue". Like the rest of `measure`, it is not part of
`configHash`.

```json
{ "measure": { "genericCtas": { "add": ["Try it free", "Discover"], "drop": ["Continue"] } } }
```

**Outputs.** Per screen, `measures.json` has `genericCtas` (the count) and `genericCtaFlags`. Each
flag carries `label` (the name as shown), `role`, `key` (the control key), `selector` (the control's CSS
path; `key` gives its role and name), `primary` (`true`, `false` or `null`) and `suggestion`.
The run total is `genericCtas` at the top of the report: `{ total, primary, screens, byLabel }`.
`byLabel` counts the flags by normalised label. `measures.md` shows the run total in its summary,
adds a "Generic CTAs" column to the top screens table, and lists the flags in a "Generic CTA labels"
table with the ones that look primary first. In `graph.sqlite`, `screen_measures` has
`generic_ctas` and `generic_ctas_json` (the flags).

### Dead ends

A state is a dead end when its coverage is complete (explored, no capped actions, not cut off by
the depth cap: the one rule in `src/measure/coverage.ts`) and it has no edge onward except to
itself. Any edge counts as onward, including mapped-but-never-pressed ones (a submit, an outbound
link), because a real user can take them. States that were never explored, were cut off by the
depth cap (`State.depthCapped`) or had actions capped are not judged. Flows follow traversable
edges only (`isTraversable` in `src/measure/graph.ts`).

A complete state with no edge of any kind is not judged either when its edges were lost rather than
missing: the crawl logged unreachable states, or the state links to other pages of the app (the
measure's rule, `edgesNotRecorded()` in `src/measure/leaves/connectivity.ts`; see
[docs/measure.md](measure.md) "Edges not recorded"). Such a state is reported as `edgesNotRecorded`
(the reason, on the screen; the state ids, in `edgesNotRecorded[]` of `measures.json`) and listed
under "Edges not recorded" in `measures.md`, never as a dead end.

## Contrast pass

`ariadne contrast` revisits each state once per theme and runs axe-core's `contrast.rules`
(default `color-contrast`) through `@axe-core/playwright`. It takes at most `contrast.maxStates`
states: those with an entry URL first, shallowest first, so states that can only be skipped do
not use up the budget. It is read-only: it loads entry URLs and never clicks, types or selects.

- **Themes** (`contrast.themes`): `colorScheme` emulation, plus `localStorage` entries written by
  an init script before any page script runs. flayr ignores `prefers-color-scheme` (next-themes,
  `enableSystem={false}`) and reads `localStorage.theme`. So the flayr config sets `twilight`
  (light) and `flare` (dark) and checks the class on `<html>` (`expectHtmlClass`). If the class is
  missing, the state is recorded as `theme-not-applied` rather than a false pass.
- **Motion:** contexts use `prefers-reduced-motion: reduce` (`contrast.reducedMotion`) so entrance
  animations that honour it are finished. axe audits at the top of the page. Scroll-driven
  effects (flayr's home card stack fades cards by scroll position) are measured as they are at
  that moment, so treat failures on such elements as "at rest, scrolled to top".
- **Reaching a state:** load the state's own `entryUrl`, nothing else. A state without one (a
  menu, dialog or tab a click opened on the same URL) is `skipped` with `skip: no-entry-url`: the
  pass does not replay clicks, because a replayed click would have to pass the crawler's risk
  checks again and the pass has none of its own. The revisited page must match the state's
  signature (`match: exact`) or at least its route and open dialogs (`match: route`); otherwise it
  is `unreachable`.
- **Skipped states are counted, not hidden.** A result with `status: skipped` carries `skip`:
  `no-entry-url`, `off-origin` (outside the start origin and `safety.allowedOrigins`),
  `excluded-route` (`excludeRoutes`), `robots` (robots.txt disallows it) or `blocked` (a redirect
  hop into `safety.blockRequestPatterns`). The origin, route and robots rules apply to the entry
  URL, to every redirect hop of it and to the URL the page ends on; a refused URL is never
  requested. An entry URL that itself matches `blockRequestPatterns` is aborted and recorded as
  `error`. The report's
  `skipped` holds the number of states per reason, and `ariadne contrast` prints it. The digest
  treats a skipped state like any other unaudited one: its contrast is `null`, not zero.
- **Coverage is reported next to every failure count** (PANT-4396). The report's `coverage` holds
  `states` (every state of the snapshot, including ones the pass skipped or never reached because
  of `maxStates` or a session limit) and, per theme, `audited` (states audited `ok`) and `failures`
  (failing elements over them). `ariadne contrast` prints it as
  `light: 0 failing elements on 25 of 45 states (20 not audited)`, `measures.md` shows the same line
  in its Contrast section, and `ariadne diff` shows `audited <theme> A/T` beside the failure count
  and adds a caveat when a side did not audit every screen. So zero failures on half the screens
  never reads as a clean result. Reports written before it have no `coverage`; the digest and the
  diff compute it from `states` and the graph.
- **Per failing element:** the axe target, an HTML snippet, its box in page coordinates,
  foreground and background, the WCAG 2 ratio and the required ratio, and the APCA Lc (colorjs.io,
  informational; WCAG 2 decides pass/fail). Every failure is counted; at most
  `contrast.maxNodesPerState` are kept. `needsReview` counts axe's undecided elements (text over
  images or gradients).
- **Inside the crawl safety layers.** Every page is the one page of a probe browser
  (`openProbePage` in `src/crawl/probe-browser.ts`, D3 and D11), opened once per theme with the
  snapshot's viewport, touch and user-agent class, the theme's `colorScheme` and `localStorage`
  init script, and `contrast.reducedMotion`. The pass opens no browser, context or page of its
  own, and axe runs in the probe's page (legacy mode, so axe opens no helper page). It obeys the
  same config as a crawl:
  - `safety.respectRobots`: robots.txt is fetched and obeyed for every navigation and redirect
    hop; a reasoned opt-out applies as it does in a crawl.
  - `safety.allowedOrigins` and `excludeRoutes`: a URL outside the start origin and the allowed
    origins, or on an excluded route, is refused before any request (its robots.txt included).
  - `safety.blockRequestPatterns`, and no request but GET, HEAD and OPTIONS. This is stricter
    than a crawl: `safety.mutatingAllowPatterns` does not apply, and `blockMutatingRequests:
    false` does not switch it off. `blockedRequests` in the report counts what was refused.
  - WebSockets, WebTransport, SharedWorkers, beacons, speculation rules, prerendering, service
    workers, downloads, popups and sub-frame navigations are blocked as in the probe browser
    (an iframe loaded from a URL stays empty, so its text is not audited); native dialogs are
    dismissed.
  - `politeness`: the pause while the host load is above `maxLoadAvg`, then `actionDelayMs`
    (raised by robots.txt's Crawl-delay) before every load, one page at a time.
  - `role.storageState`, `userAgentSuffix` and `signature.*`, as in the crawl.
- **Resumable.** It takes the crawl lock. The report is written after every state (atomically,
  mode 0600), so a stopped run resumes where it left off (`--session-limit` stops cleanly). A
  report of another snapshot or another `contrastVersion` is not resumed: the pass starts a new
  one. `contrastVersion` is 2 since states are revisited by entry URL only.

## UI laws

Three measures for the "seven UI/UX laws" checklist (PANT-3229; code in `src/ui-laws.ts`, judged in
`src/digest.ts`). They are reported, not scored: they add flags, never points. The thresholds are
`measure.laws`:

| Setting | Default | Meaning |
|---|---|---|
| `primaryActionsTarget` | 1 | Primary actions per screen and theme before the screen is flagged |
| `primaryMinRatio` | 3 | WCAG 2 ratio of an action's fill against its surround that makes it primary |
| `accentMinChroma` | 0.06 | OKLCH chroma a colour needs to count as accent (greys never do) |
| `accentMaxShare` | 0.15 | Accent share of the screenshot above which the screen is flagged |
| `progressMinSteps` | 3 | A flow with more steps than this must show progress on each step |

### Primary actions (Von Restorff) and colour share (60-30-10)

Both come from the contrast pass. With `contrast.uiLaws` on (the default), after axe has run on a
state in a theme, the pass takes one viewport screenshot (PNG, CSS pixels, animations stopped, no
caret) and the boxes of the actions in the first viewport: visible, enabled buttons, links,
`role=button|link`, button-type inputs and `summary`, at least 8 px, not nested in another action,
not `aria-hidden` or `inert`. It decodes the screenshot in Node (`decodePng`) and keeps
`ContrastResult.uiLaws` (`UiLawsSample`): the colour clusters and the action fills. Nothing is
clicked and no request is sent. A failure to sample is recorded as `uiLawsError` and does not fail
the audit. `contrast.uiLaws: false` takes no sample.

- **Colour clusters.** Pixels are bucketed (4 bits a channel), then buckets within an OKLab
  distance of 0.06 are merged, largest first. A cluster has its most common colour (`hex`), its
  share of the pixels and its OKLCH chroma. At most 12 clusters of 0.5% or more are kept.
- **Action fill.** The most common colour inside the action's box (inset by up to 3 px, away from
  borders and rounded corners) is its fill; when it covers at least half of the box the action is
  solid. The surround is the most common colour of a 6 px ring outside the box. Boxes taller than
  120 px or larger than 15% of the viewport are cards or banners, not actions, and are skipped. The
  ratio is WCAG 2 (fill against surround); APCA Lc is informational. A ghost or text button has the
  page as its fill, so its ratio is about 1.
- **Primary actions** (`screens[].uiLaws.primaryActions[theme]`): `count` of solid actions with a
  ratio of `primaryMinRatio` or more, the `actions` themselves (name, fill, surround, ratio, APCA),
  most prominent first, and `standout`: the top one's ratio and the next action's (the second
  primary's, else the best other solid action's, else 1). A count above `primaryActionsTarget` adds
  the flag `primary-actions <theme> <count> > <target>`. A count of 0 is reported, not flagged.
- **Colour share** (`screens[].uiLaws.colourShare[theme]`): `top` (the three largest clusters),
  `dominant` and `secondary` (the first two shares), and `accent`: the summed share of the coloured
  clusters (chroma at least `accentMinChroma`) beyond the top two, with `accentColours`. An accent
  above `accentMaxShare` adds the flag `accent <theme> <n>% > <max>%`.

A theme whose result is not `ok`, has no sample, or comes from a report written before PANT-3229 is
`null` and never flagged. Without a contrast report, both records are empty.

### Progress on long flows (Zeigarnik)

From the snapshot alone. The collector records on each state (`State.stepMarkers`, schema in
[graph-schema.md](graph-schema.md)) whether it shows a visible `role="progressbar"` or `<progress>`
(`progressbar`), and a visible step list (`stepList`): a list or `nav` that holds
`aria-current="step"`, or one whose label (`aria-label`, `aria-labelledby`) says "step(s)" or
"progress" and has two or more items. "Step N of M" text (`text`) and `aria-current="step"` were
already recorded.

For each found flow, `flows[].progress` checks the path's states after the start (the start itself
for a flow of no steps): per state `indicators[id]` is `progressbar`, `step-list`, `step-text`,
`null` (none) or `unknown` (a snapshot taken before these markers existed, with no step text).
`required` is true when the flow has more than `progressMinSteps` steps; `flagged` when it is
required and any checked state is `null` (`missing`). Unknown states are listed in `unknown`, never
flagged. A flow whose path was not found has `progress: null`.

### Where they show

- `measures.json`: `screens[].uiLaws` (`primaryActions`, `colourShare`, `flags`) and
  `flows[].progress`; `config.laws` holds the thresholds used.
- Markdown: a summary line (screens flagged, long flows without progress), a Progress column in the
  flows table (`not needed`, `shown`, `**missing** on n/m`, `unknown`), and a "UI laws" table (route,
  screen, theme, primary actions, standout, top three colours, accent, flags) when the report has
  contrast themes, flagged screens first.
- SQLite: `screen_measures.ui_laws_json` and `ui_law_flags_json`; `flow_measures.progress_json`
  and `progress_flagged` (see [graph-schema.md](graph-schema.md#measures-tables)).

## Outputs

- `measures.json`: the `MeasuresReport` (`screens[]` with their `uiLaws`, `flows[]` with their
  `progress`, `deadEnds[]`, `edgesNotRecorded[]`, and the config used).
- `graph.sqlite` gains `screen_measures`, `flow_measures` and `contrast_failures`
  (see [graph-schema.md](graph-schema.md#measures-tables)).
- Markdown (`--md`): top screens by score with their contributors, the flows table (with its
  Progress column), the UI laws table, dead ends, generic CTA labels, and the worst contrast failures.
