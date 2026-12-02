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
- `finalAction` (optional): a regex for an edge on the last state that completes the flow but is
  never pressed (for example "Get started" or "Publish"). It counts as a step and shows as
  `(not pressed)`.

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
are steps 10, clicks 10, typingFields 8 and screens 6.

### Dead ends

A state is a dead end when its coverage is complete (explored, no capped actions, not cut off by
the depth cap: the one rule in `src/measure/coverage.ts`) and it has no edge onward except to
itself. Any edge counts as onward, including mapped-but-never-pressed ones (a submit, an outbound
link), because a real user can take them. States that were never explored, were cut off by the
depth cap (`State.depthCapped`) or had actions capped are not judged. Flows follow traversable
edges only (`isTraversable` in `src/measure/graph.ts`).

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

## Outputs

- `measures.json`: the `MeasuresReport` (`screens[]`, `flows[]`, `deadEnds[]`, and the config
  used).
- `graph.sqlite` gains `screen_measures`, `flow_measures` and `contrast_failures`
  (see [graph-schema.md](graph-schema.md#measures-tables)).
- Markdown (`--md`): top screens by score with their contributors, the flows table, dead ends, and
  the worst contrast failures.
