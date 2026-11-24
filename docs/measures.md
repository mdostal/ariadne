# Measures (PANT-1388)

Measure reads a snapshot (`graph.json`) and, optionally, a contrast report (`contrast.json`). It
writes `measures.json`, adds the measures tables to `graph.sqlite`, and prints a markdown digest.
The code is `src/measure.ts` (definitions), `src/contrast.ts` (the contrast pass) and
`src/measure-out.ts` (markdown and SQLite). Every number below is a config value
(`measure.*`, `contrast.*` in `src/config.ts`), not a constant. Override them per target in
`configs/*.json`.

```sh
# 1. Crawl (as before)
npx tsx src/cli.ts crawl --config configs/flayr-signed-out.json --viewport desktop
# 2. Contrast: revisit each state in each theme and run axe (polite, resumable, takes the crawl lock)
npx tsx src/cli.ts contrast --config configs/flayr-signed-out.json runs/<snapshot-id> [--max-states 50] [--session-limit 500]
# 3. Measure: pure computation, no browser. Picks up runs/<id>/contrast.json if present.
npx tsx src/cli.ts measure --config configs/flayr-signed-out.json runs/<snapshot-id> --md docs/runs/<date>-measures.md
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

### Typical path (PANT-1390)

Every flow is measured twice. `flows[i]` is the **shortest** path (fewest steps; ties go to the
edge discovered first). `flows[i].typical` is the **typical** path: the cheapest path by
`measure.typical`, which models a person who uses what they can see:

| Setting | Default | Meaning |
|---|---|---|
| `stepCost` | 1 | Cost of every step. |
| `visibilityCost` | visible 0, folded 0.5, hidden 1.5 | Extra cost by where the control was: in the first viewport, below the fold, or inside a closed menu or collapsed section. |
| `labelCosts` | [] | `{ match, cost }`: extra cost (negative = cheaper) when the step's label matches; first match wins. `stepCost + cost` must stay above 0. |

The typical path also passes through the flow's `typicalVia` waypoints after its `via`, e.g. the
nav page a person would open first (`/campaigns` before `/campaigns/new`). `cost` is the path's
total cost and `steps` its step count, so the two can be compared with the shortest path's steps.
Each variant also reports `heaviest`, the highest-scoring screen on its path.

`observedMedianSteps` on a flow is the median steps seen in real traffic. It is hand-entered
until PostHog is wired in. The report shows it next to the crawl minimum.

### Dead ends

A state is a dead end when it was explored, sits below the crawl's depth cap, and has no edge
onward except to itself. Any edge counts as onward, including mapped-but-never-pressed ones (a
submit, an outbound link), because a real user can take them. States that were never explored, or
were cut off by the depth cap, are not judged.

## Contrast pass

`ariadne contrast` revisits each state once per theme (shallowest first, up to
`contrast.maxStates`) and runs axe-core's `contrast.rules` (default `color-contrast`) through
`@axe-core/playwright`.

- **Themes** (`contrast.themes`): `colorScheme` emulation, plus `localStorage` entries written by
  an init script before any page script runs. flayr ignores `prefers-color-scheme` (next-themes,
  `enableSystem={false}`) and reads `localStorage.theme`. So the flayr config sets `twilight`
  (light) and `flare` (dark) and checks the class on `<html>` (`expectHtmlClass`). If the class is
  missing, the state is recorded as `theme-not-applied` rather than a false pass.
- **Motion:** contexts use `prefers-reduced-motion: reduce` (`contrast.reducedMotion`) so entrance
  animations that honour it are finished. axe audits at the top of the page. Scroll-driven
  effects (flayr's home card stack fades cards by scroll position) are measured as they are at
  that moment, so treat failures on such elements as "at rest, scrolled to top".
- **Reaching a state:** load the nearest ancestor with an `entryUrl`, then replay the recorded
  actions. These are only actions the crawler already performed safely. The revisited page must
  match the state's signature (`match: exact`) or at least its route and open dialogs
  (`match: route`); otherwise it is `unreachable`.
- **Per failing element:** the axe target, an HTML snippet, its box in page coordinates,
  foreground and background, the WCAG 2 ratio and the required ratio, and the APCA Lc (colorjs.io,
  informational; WCAG 2 decides pass/fail). Every failure is counted; at most
  `contrast.maxNodesPerState` are kept. `needsReview` counts axe's undecided elements (text over
  images or gradients).
- **Polite and safe:** one browser, one page, the same request guards as the crawler (analytics
  and every mutating request aborted), `actionDelayMs` after each load and action, a pause while
  the load is above `maxLoadAvg`, and the crawl lock. The report is written after every state, so
  a stopped run resumes where it left off (`--session-limit` stops cleanly).

## Outputs

- `measures.json`: the `MeasuresReport` (`screens[]`, `flows[]`, `deadEnds[]`, and the config
  used).
- `graph.sqlite` gains `screen_measures`, `flow_measures` and `contrast_failures`
  (see [graph-schema.md](graph-schema.md#measures-tables)).
- Markdown (`--md`): top screens by score with their contributors, the flows table, dead ends, and
  the worst contrast failures.
