# Flows

A flow is a task a person does in the app, declared in the target's measure config
(`configs/<target>.measure.json`) as a start, an optional series of stops and a goal. Each is a
**state matcher**. This page covers the matcher rules (contract C4: `src/measure/matcher.ts` and
`src/measure/config.ts`) and [flow resolution](#flow-resolution) (`src/measure/flows.ts`), which
turns every flow into one path. Path timing is documented with the engines that do it.

## StateMatcher

```ts
type TextPattern = string | { re: string; flags?: string };
interface StateMatcher {
  route?: TextPattern;    // the normalized route
  title?: TextPattern;    // the page title
  heading?: TextPattern;  // any heading
  dialog?: TextPattern;   // any open dialog's name
  control?: { role?: string; name: TextPattern };  // any non-hidden control
}
```

`matches(m, page)` is the only function that evaluates a matcher. It works on a `MatchablePage`
(`{ route, title, headings, dialogs, controls: { role, name }[] }`), which is built in one of two
ways, both projecting the page the same way:

- `matchablePageFromRaw(raw, cfg.signature)` from a live crawl page: the route is
  `normalizeRoute(raw.url)`, exactly as `State.route` is built.
- `matchablePageFromState(state)` from a stored state.

Hidden controls are never part of a MatchablePage. Folded controls and controls inside
`signature.ignoreSelectors` regions are.

### AND semantics

Every field present in a matcher must match. A matcher needs at least one field, and an empty one
fails validation. Unknown keys fail validation too, so a typo such as `titel` can never quietly drop
a condition.

- `heading` matches when **any** heading matches, and `dialog` when **any** open dialog matches.
- `control` matches when **one** non-hidden control has the role (when `role` is given; compared
  case-insensitively) **and** a matching name. Role and name must belong to the same control.
- In a flow's `to`, `control` means the last step presses that control. The step may be blocked:
  the control is matched, never pressed.

### Pattern rules

| Pattern | Name fields (title, heading, dialog, control name) | `route` |
|---|---|---|
| String without `*` | Equal after `normalizeName` on both sides (lower case, every number folded to `#`, whitespace collapsed, at most 80 characters). `Step 2 of 3` matches `step 9 of 9` but not `Step 2`. | Equal to the `normalizeRoute` output, both lower-cased. No digit folding: `/v#` does not match `/v2`. Ids are already `:id`. |
| String with `*` (glob) | `*` matches any run of characters, including an empty one. The comparison is the same as the row above, and every other character is literal (`.`, `(`, `+`, `[`, `$` and so on). | The same, against the lower-cased route: `/settings/*` matches `/settings/:id/billing`. |
| `{ re, flags? }` | What `new RegExp(re, flags ?? 'i').test()` answers on the raw trimmed text, without normalizeName, so digits are kept (computed by the linear engine, below). | The same on the `normalizeRoute` output as is, not lower-cased. |

A string is never a regex. In particular, `/.../` is a plain string, and a route pattern that starts
with `/` is an exact route or a glob.

**Crawled text is never a wildcard.** Before a name field's subject is normalised, `literalText()`
replaces every `*` in it with a space and collapses whitespace. flow-suggester applies the same
`literalText()` to every crawled name it turns into a pattern, so a suggested matcher has no `*` and
still matches the control it came from.

### Safety limits (SEC MOD-9)

Patterns come from config files and, later, from the UI. They run inside the crawler and on the read
path, so they must never take polynomial or exponential time.

- **Globs are linear.** A glob is never turned into a regex. Runs of `*` collapse into one (`a**b` is
  `a*b`). The pattern is split on `*`: the first segment is anchored at the start, the last at the
  end, and each middle segment is found left to right with `indexOf`, with no backtracking. A pattern
  may hold at most **8** `*` (`MAX_GLOB_STARS`, counted after collapsing). More is a config error
  (`invalid-config`). A string pattern is at most 500 characters.
- **`{ re }` only in tracked files.** `validateTextPattern(p, { allowRegex })` accepts a regex only
  with `allowRegex: true`. That covers `configs/<target>.measure.json`,
  `configs/<target>.priorities.json` and an inline crawl-config `measureConfig`, all of which are
  written by a person and reviewed in git. Anything read from the `ARIADNE_HOME` overlay uses
  `allowRegex: false`.
- **Regexes run in linear time.** A `{ re }` pattern is never run by the JavaScript `RegExp` engine,
  which backtracks. `RegExp` only checks its syntax. The pattern is compiled into a Thompson NFA
  (`src/measure/linear-regex.ts`) and simulated one subject character at a time with a set of live
  states. Every character test (a literal, `.`, a class, `\d \w \s`) is built once, at compile time,
  into a set of code point ranges with an ASCII bitmap, with case folding already applied. Testing
  one character is therefore a bitmap lookup for ASCII and a binary search over the ranges
  otherwise, however many items the class listed. A whole test costs at most
  *subject length x NFA states x log2(ranges)*, whatever the pattern: `.*of.*of.*done`, `(a+)+$`
  and `(a|ab)(a|ab)…x` are all linear.
- **Case folding is exact.** Under `i`, two characters match each other exactly when `RegExp`'s
  Canonicalize says so, including the irregular pairs: `ſ` ~ `s` and `K` (Kelvin) ~ `k` only with
  `u`, `ǅ` ~ `ǆ` ~ `Ǆ`, `ı` alone with `u`, and pairs whose upper case is several characters
  (`ΐ` ~ `ΐ`, `ﬅ` ~ `ﬆ` with `u`). The equivalence groups are derived once per process and mode
  from single-character checks against the native engine, which cannot backtrack. A
  negated class is complemented after folding, as `RegExp` does. test/matcher.test.ts compares the
  engine with `RegExp` on a corpus, on the irregular pairs, and in a seeded fuzz weighted toward
  classes and `i`/`iu`.
- **What a regex may use.** Literals, `.`, classes, `\d \D \w \W \s \S`, `\b \B`, `^ $`, groups
  (`( )`, `(?: )`, `(?<name> )`), alternation, the quantifiers `* + ? {n} {n,} {n,m}` (lazy forms
  too), the escapes `\t \n \r \v \f \0 \xHH \uHHHH \u{…}`, `\cX` with X an ASCII letter, and the
  flags `i m s u d`. Refused: lookahead and lookbehind, backreferences, `\p{…}`, `\c` without an
  ASCII letter, the flags `g`, `y` and `v`, a source over 256 characters, and a pattern whose NFA
  would have more than 500 states (`MAX_NFA_STATES`; `{n,m}` repeats its body, so `a{0,1000}` is
  refused). A regex tests at most the first 1,000 characters of its subject.
- **The bound, and how it is tested.** A state is visited at most once per subject position, so a
  test makes at most *NFA states x (subject length + 1)* visits, each one set lookup.
  `LinearRegex.countSteps()` counts the visits, and test/matcher.test.ts asserts that bound exactly
  for every hostile pattern, the corpus sweep, the large-class patterns and a generated worst case
  at the caps (the largest class the source cap allows, the most states, and a 1,000-character
  subject that keeps the states live), with `i`, `iu` and no flags. Wall-clock time is checked only
  coarsely (the fastest of several runs under 500 ms), so the tests pass on a loaded machine. On
  an idle development machine the slowest worst-case test took about 14 ms. Case-folding tables are
  built on the first `i` pattern of a process: about 30 ms without `u` and 50 ms with it.
- **Unvalidated patterns never run.** Before any `re` is compiled for matching, the same check runs
  again, so a pattern that skipped validation is refused, not run.
- When a regex is refused, the error suggests the glob form (`*of*done`), which is always linear.

## Flow declarations

```ts
interface FlowDecl { id: FlowId; name: string; from?: StateMatcher; to: StateMatcher; via?: StateMatcher[] }
interface JoinedFlowDecl { id: FlowId; name: string; seam: 'role-switch';
  segments: { role: string; config: string; from?: StateMatcher; to: StateMatcher; via?: StateMatcher[] }[] }
```

- **Ids.** A flow id must match `^[a-z0-9]+(-[a-z0-9]+)*$`: lower-case words joined by single
  hyphens, at most 64 characters. It is unique within the target's flows, joined flows included.
  Ratings key on it, so an id that has been rated is never reused for another flow (Decision 6).
  Auto flows are `auto:<stateId>`, and accepted suggestions are `sugg-<shortid>`. Neither appears in
  a config file.
- `from` defaults to the start state. `via` lists stops in order.
- A joined flow spans two roles. It has at least 2 segments (each with a non-empty `role` and
  `config`) and `seam: "role-switch"`. It is declared and shown, but never crawled.

### Match precedence

When several states satisfy a flow's `from` or `to`, the state with the lowest approximate cost wins,
then the one with fewer hops, then the one discovered first. `via` uses the same order. This rule
belongs to flow resolution. The crawler's live hook (below) only records the first state, in
discovery order, that satisfies each `to`.

## The measure config

`configs/<target>.measure.json`:

```json
{
  "measureConfigVersion": 1,
  "target": "flayr",
  "flows": [
    { "id": "create-campaign", "name": "Create a campaign",
      "to": { "route": "/campaigns/new/*", "heading": "Review" } }
  ],
  "presets": {},
  "presetFor": { "desktop": "none", "tablet": "none", "mobile": "none", "custom": "none" },
  "levelsK": 3
}
```

`validateMeasureConfig` refuses the following, and each `ConfigError` names the field:

- a `measureConfigVersion` other than 1, or a `target` that is not a slug;
- a duplicate or non-slug flow id, or a missing `name` or `to`;
- an invalid matcher;
- a joined flow with fewer than 2 or more than 8 segments (`MAX_JOINED_SEGMENTS`), or a seam other
  than `role-switch`;
- a `via` with more than 16 stops (`MAX_VIA_STOPS`) on a flow or a segment;
- `presets` that is not an object of objects (the preset shape belongs to the path-cost engine);
- a `presetFor` without all four viewport classes;
- a `levelsK` that is not an integer >= 1;
- any unknown key.

**Loading.** `loadConfig(path, { measureConfigPath })` sets `CrawlConfig.measureConfig` from
`--measure-config <file>` when it is given, else from `<config dir>/<target>.measure.json` when that
file exists, else `null`. The measure config's `target` must equal the crawl config's. A loaded
measure config is part of `configHash` by content; a `null` one is left out, so older configs keep
their hash. A crawl config may also carry `measureConfig` inline, but never together with a file
(`--measure-config` or the sibling): having both is a config error naming both sources.

**Hash.** `hashMeasureConfig(mc)` is the sha256 of `canonicalJson` of the six fields above. It equals
`measureConfigHash()` (src/measure/scores.ts) of the resolved config built from the same file, which
drops only `sourcePath`. Every crawl with a measure config writes it to `Snapshot.measureConfigHash`.
A crawl without one writes `null`.

**Live goal hook.** With a measure config, the crawler checks each new state (`addState`) against
every `FlowDecl.to`. Joined flows are skipped. It keeps the first matching state per flow in memory
(`Crawler.goalHits`, flow id → state id) and logs `= goal <id> reached at <state>`. The hook only
reads. It changes no queue, edge, priority or state field, so the discovery order is the same as a
crawl without a measure config. On `--resume` the hits are rebuilt from the stored states, in
discovery order, and `Snapshot.measureConfigHash` keeps its first-run value, like `configHash`; a
measure config that changed since is logged as a warning. Steering a crawl towards goals belongs to `flows` mode.

## The priorities file

`configs/<target>.priorities.json`:

```json
{
  "prioritiesVersion": 1,
  "target": "flayr",
  "rules": [
    { "match": { "route": "/admin/*" }, "weight": -2 },
    { "match": { "feature": "/campaigns|campaigns" }, "weight": 1.5 }
  ]
}
```

Each rule has exactly one match key: `route`, a TextPattern, or `feature`, a feature id (C7). The
`weight` must be a finite number between -1e6 and 1e6 (`MAX_PRIORITY_WEIGHT`), and negative weights
are allowed. `validatePriorities` names the failing field, for example `rules[0].weight`. The
priority frontier (docs/decisions.md D10) adds each matching route rule's weight to a state's
priority; `feature` rules score 0 until crawl-mode-flows.

## Flow resolution

`resolveFlows(graph, cfg, opts)` (`src/measure/flows.ts`) takes one measured snapshot and its
resolved measure config and returns one record per flow. Each record is `resolved` with a single
`FlowPath` (contract C5, `src/measure/engines/types.ts`), or `not-found` with an error. It only
chooses paths. Engines time the chosen path afterwards and never pick their own (grill H5), so two
engines always time the same steps.

```ts
interface PathStep { from: string; to: string | null;   // to null = blocked last step
  action: ActionRef; control: Control | null; blocked: boolean; segment: number }
interface FlowPath { flowId: FlowId; steps: PathStep[]; seams: number[];
  viewport: Viewport & { class: ViewportClass } }
interface ResolvedFlow { id; name; kind: 'auto' | 'config' | 'joined'; status: 'resolved' | 'not-found';
  path: FlowPath | null; fewestHops: number | null; error: string | null; coverage: Coverage }
```

The result lists the declared flows in config order, then the auto flows in discovery order. It is
deterministic: the same graph, config and options give an identical result, and nothing passed in is
changed. A step's `action` and `control` are the graph's own objects.

### The three kinds

- **Auto.** One flow per state other than the start state: id `auto:<stateId>`, name
  `Reach <title, or the route when the title is empty>`. The target is that state id, not a matcher.
  `fewestHops` is the same number as the `levels.minSteps` leaf. A snapshot with no start state has
  no auto flow.
- **Config.** A `FlowDecl`. `from` defaults to the start state (the first state with no parent at
  depth 0). `via` stops are passed in order. Every step has `segment: 0` and `seams` is empty.
- **Joined.** A `JoinedFlowDecl`. Each segment is resolved like a config flow, in the graph of its
  own crawl set, and the segments' steps are concatenated. Each step carries its segment index, and
  `seams` holds the index of the first step of every segment after the first. The role switch at a
  seam is declared and shown. It is never crawled.

### The traversable-edge rule

A path uses only traversable edges: `to !== null` and `note` is null, `inferred-from-href` or
`new-tab`. This is `isTraversable()` in `src/measure/graph.ts`, the same function the Levels and
Connectivity leaves use. `activated` is not consulted. An `inferred-from-href` edge is a link to a
known state that a user can click, so it is traversed like a performed edge. Blocked edges (risky,
`robots`, `excluded`), `budget:*` edges and `left-app` edges are never traversed, whatever their `to`.

The one exception is the last step of a flow whose `to` has a `control`.

### The last step of a `to.control` flow

When `to` names a control, `to` first selects states as any matcher does, and the path then ends by
pressing that control on the chosen state. For each non-hidden control with the role (when given)
and a matching name:

| What the graph holds for the control | The last step |
|---|---|
| A traversable edge | That edge: `to` is the state it leads to, `blocked: false`. |
| An edge that maps the control without pressing it (`to: null`, a risk, `activated: false`) | `to: null`, `blocked: true`, the edge's action. |
| No such edge, but the control's own `risk` is set | `to: null`, `blocked: true`, a click on the control. |
| Only an exit outside the graph (`budget:*`, `left-app`, a new tab with no state) | Nothing: the control was pressed, but its result is not in the graph. |
| No edge and no risk | Nothing: the control was never pressed. |

When no matching state gives a last step, the flow is `not-found`. The error is
`control pressed, but its result is outside the graph (<the edge notes>)` when the crawler pressed
the control and the result was a budget or left-app exit, and `control never pressed` otherwise. No
outcome is made up. A blocked press is only ever the last step of a config flow or of a joined
segment.

### Path selection and match precedence

A config flow or segment is one Dijkstra search over the traversable edges, from every state that
matches `from` to every state that matches `to`. The search is layered by how many `via` stops the
walk has passed: arriving at a state passes every next stop that state satisfies. A label is
(approximate cost, hops, discovery order of the `from` state the path starts at), compared in that
order. The result is the best path over the whole flow by the C4 precedence:

1. the lowest total approximate cost, through the `via` stops in order;
2. then the fewest hops among paths of that cost;
3. then the `to` state with the lower discovery order (the index in `graph.states`);
4. then the `from` state with the lower discovery order.

Stops are not chosen one leg at a time. A stop that is near the start but cannot reach the rest of
the flow is never chosen, and a nearer stop loses to a farther one that gives a cheaper whole path.
A state may satisfy several stops at once, and a start that already matches a stop passes it with no
step. When several states match `from`, the path starts at the one that gives the best path, and a
tie between two of them goes to the one discovered first, whatever states lie in between. With
`to.control`, the path and the press are chosen together by total cost, then hops, then discovery
order, then control order, then edge order.

`fewestHops` is a separate unweighted count: the fewest steps from the same `from` states to the same
`to` states, passing the `via` stops in order, with a final press counted as one step. It is in the
same unit as `path.steps`, so `fewestHops <= path.steps.length` always holds. The two differ when
the cheapest path takes more, cheaper steps. For a joined flow it is the sum over the segments.

### The approximate step cost

`approxStepCost(action, preset)` prices one step in seconds from the preset's constants alone. It
reads no control box and belongs to no engine. The preset is
`cfg.presets[cfg.presetFor[viewport.class]]`. `Pbar` is a fixed 2-bit pointing estimate.

| Action | Pointer preset (`touch: false`) | Touch preset (`touch: true`) |
|---|---|---|
| `Pbar` | `fitts.a + 2 * fitts.b` | `tap.a + 2 * tap.b` |
| click, or a blocked press | `M + Pbar + 2B` | `M + Pbar` |
| type | click + `K * length(action.value ?? '')` | the same |
| select | `M + 2 * (Pbar + 2B)` | `M + 2 * Pbar` |
| navigate | `M` | `M` |

Costs are summed in whole microseconds, so two paths with equal cost compare equal and the tie goes
to hops. When the config declares no preset for the viewport class, every step costs 1 and the
cheapest path is a fewest-hops path. A declared preset that cannot price a step (a missing or
non-finite constant, or a step that would cost less than zero) is a `ConfigError`.

### Joined flows and crawl sets

A segment's `config` is a crawl config path. A relative one resolves against the measure config
file's directory. Segment 0 is resolved in the member being measured, and the joined record is
produced only for members whose crawl set was crawled with `segments[0].config`
(`opts.memberConfigPath`, from `set.json`). Other members, and snapshots outside any crawl set, have
no record for it.

Each later segment is resolved in the graph that `segmentGraphLookup(read, viewportClass,
viewportName)` gives for its config:

- crawl sets are tried newest first (`createdAt`, then id);
- a set counts when its `set.json` `configPath` is the same absolute path;
- in it, the member with the same viewport name is preferred, then the first member of the same
  viewport class in manifest order;
- a member with no snapshot, no readable graph, or a graph of another set or class is passed over.

`segmentReadIn(runsRoot)` supplies the sets and graphs through the read library's checked readers.

### Not found

A `not-found` flow has `path: null`, `fewestHops: null` and an `error` that names what failed:

| Case | Error starts with |
|---|---|
| `from`, `to` or a `via` stop matches no state | `from matches no state: {…}`, `to matches no state: {…}`, `via[i] matches no state: {…}` |
| States match, but no traversable path joins them | `no traversable path from … to a state matching …`, naming the first stop (or `to`) that cannot be reached after the stops before it |
| The `to.control` control was never pressed and is not risky | `control never pressed` |
| The `to.control` control was pressed, with a budget or left-app exit only | `control pressed, but its result is outside the graph (…)` |
| An auto flow's path would pass the auto-flow step cap | `auto-flow step cap: …` |
| A joined segment has no crawl set, or does not resolve | `segment i (role …, config <absolute path>): …` |
| A cap was exceeded | the cap and the number found |

### Partial crawls

Paths use recorded edges only, so on a crawl that is not complete a resolved path is the cheapest
found so far, and a `not-found` goal may still exist. Every record carries `coverage`, the
`graphCoverage` of the graph searched (for a joined flow, of all its segments' graphs together: see
[docs/measure.md](measure.md)). When it is not `complete`, a `not-found` error also says how many
states are not fully explored. An unexplored state can be a goal, but no path passes through it,
because it has no recorded exits. When the snapshot logged unreachable states, the error adds that
`reach()` may have failed and left edges out (t-034).

### Caps

| Cap | Value | Past it |
|---|---|---|
| `MAX_SEARCH_STATES` | 20,000 states | no flow is resolved in that graph; declared flows are `not-found`, and there are no auto flows |
| `MAX_SEARCH_EDGES` | 400,000 edges | the same |
| `MAX_VIA_STOPS` | 16 per flow or segment | `validateMeasureConfig` refuses the config (`invalid-config`, naming the field); a config that skipped validation gets that flow `not-found` |
| `MAX_JOINED_SEGMENTS` | 8 per joined flow | the same |
| `MAX_AUTO_FLOW_STEPS` | 200,000 steps over all auto flows of one snapshot | the auto flow whose path would pass the total is `not-found`; shorter ones after it are still built |

A config flow or segment runs one Dijkstra search and one breadth-first search over (state, stops
passed): at most (via + 1) × V search nodes and (via + 1) × E edges each, so 340,000 nodes and
6,800,000 edges at the caps. All auto flows of a snapshot share one Dijkstra search and one
breadth-first search over the plain graph.

**Auto-flow paths.** A snapshot has one auto flow per state, and a path can be as long as the graph
is deep, so the paths together could hold V × depth steps. They are built in discovery order, and
their total is capped at `MAX_AUTO_FLOW_STEPS`. A path's length is known before it is built, so
nothing past the cap is allocated. A chain of 20,000 states resolves in under a second, with 632
auto flows built and the rest `not-found` by the cap. A flayr-size member (about 120 states) holds a
few hundred steps. For path-selection-leaves: every step references the graph's own `action` and
`control` objects, so the paths cost little in memory, but each step written to `scores.json` is a
full copy of its control. Budget for at most 200,000 steps per member, and time flows one at a time.
