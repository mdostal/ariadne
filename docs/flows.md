# Flows

A flow is a task a person does in the app, declared in the target's measure config
(`configs/<target>.measure.json`) as a start, an optional series of stops and a goal. Each is a
**state matcher**. This page covers the matcher rules (contract C4: `src/measure/matcher.ts` and
`src/measure/config.ts`) and [flow resolution](#flow-resolution) (`src/measure/flows.ts`), which
turns every flow into one path, and [engine A](#engine-a) (`src/measure/engines/klm.ts`), which
times that path.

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
priority, and each `feature` rule's weight to the priority of every state whose live feature id is
the rule's (see [Walkthroughs](#walkthroughs)).

## Walkthroughs

`ariadne crawl --mode flows` walks towards every `FlowDecl` of the measure config, and
`--mode full --flows-first` does the same in a first phase before mapping everything. Each flow
gets one walkthrough (C7, `src/crawl/walkthrough.ts`), written to `runs/<id>/walkthroughs.json`
(docs/graph-schema.md) and kept in `CheckpointV2.walkthroughs`. Formulas and phases:
docs/decisions.md D10 part 4.

```ts
interface Walkthrough {
  flowId: FlowId; status: 'reached' | 'not-found' | 'pending';
  reachedState: string | null; path: ActionRef[]; statesExplored: number;
  fallbackUsed: boolean; featureId: FeatureId | null;
}
```

- **Only the order changes.** The goal heuristic (term overlap between the flow's `to`/`via`
  patterns and a state's route, title, headings and discovering control, plus route-prefix
  progress towards `to.route`) scores the frontier's goal part. It never picks an action, presses a
  control or fills a form: every safety rule holds as in any crawl.
- **`reached`.** The first new state that matches `to` and whose discovery chain passes the `via`
  stops in order. A `to.control` that is risky (a Publish, a Pay) counts as reached when the control
  is present on the page: it is never pressed, and its blocked `activated: false` edge is recorded at
  once. `reachedState` is that state, `path` the actions from the start state to it (each state's
  `via`), `statesExplored` the explores begun at that moment, `featureId` the features.json feature
  holding the state. A walkthrough starts at the start state; a declared `from` is an implicit
  first stop it must pass before the `via` stops.
- **`pending`.** Not reached yet while the crawl can still reach it: in an interrupted session, or
  while a `--flows-first` crawl's full phase still has work queued.
- **`not-found`.** The crawl ended (`complete` or `budget-exhausted`) without reaching it: `--mode
  flows` on its budget or an empty frontier, `--flows-first` when its full phase ends with an empty
  frontier or an overall cap. `reachedState` is null, `path` empty, `statesExplored` the explores at
  the end. An unreached flow is always written, never dropped (R7); the Features view shows it.
- **`fallbackUsed`.** The flow's goal score did not improve for `frontier.plateau` explores (default
  25), so the crawl switched to expanding its feature (the route prefix of `to.route`, else of its
  best-scoring state) in full-mode order. A flow whose words appear on no control or heading on the
  way (a "Publish" reached through "Compose") is usually found this way.
- **Joined flows are not walked.** A `JoinedFlowDecl` spans two roles' crawl sets and is measured by
  joining them (flow resolution, below); it never gets a walkthrough, and the crawl log says so once.
- `--mode flows` ends `complete` once every flow is reached (stopReason `every declared flow
  reached; N states left unexplored`). That means the walkthroughs are done, not that the app is
  fully mapped: use `--mode full` or `--flows-first` for a full map. With no `FlowDecl` it crawls
  like bounded.
- **Limit.** Term overlap only helps when the goal's words appear along the way (routes, titles,
  headings, link names). A goal named only on its own page gets no signal until the plateau
  fallback; add a `via` stop that names a page on the way. `--flows-first` turns to its full phase once every flow is reached or every unreached
  flow's fallback has nothing left to expand.

## Suggester

Every crawl, in every mode, proposes candidate flows from five deterministic rules and keeps
`runs/<id>/suggestions.json` current (C6, docs/graph-schema.md). The suggester is a pure function
over what the crawl captured (`src/measure/suggest.ts`): the crawler calls it on each newly recorded
state, after `addState`. It never presses, types or navigates, never touches the frontier, and never
writes the overlay or a tracked file. A suggestion becomes a flow only when someone accepts it
(flows-accept-cli writes it to the overlay as `sugg-<first 8 hex of its id>`).

### Rules

The four per-state rules read the recorded state and the page it was collected from (`RawPage`).
Only non-hidden controls count.

| Rule | Fires on | `to` |
|---|---|---|
| `verb` | a control whose normalized name holds a whole word among create, new, add, invite, connect, build, set up, upload ("Address" and "Renew" do not) | `{ control: { role, name } }` |
| `form-submit` | a submit control inside a form, blocked or not (`isSubmit && inForm`) | `{ control: { role, name } }` |
| `wizard` | the last step of a wizard: "Step n of m" text with n = m (m >= 2), or, with no such text, `aria-current="step"` and no visible control named "Next ..." or "Continue ..." | `{ control }` of the page's first submit (none: no suggestion) |
| `create-dialog` | an open dialog named "Create ..." or "New ..." | `{ dialog: name }` |
| `betweenness-entry` | a hub: a state whose betweenness is above 0 and at least the graph's p90 (nearest rank; only on a graph of 10 states or more), with a traversable edge to a still-unexplored state (queued, not being explored) in another route prefix | `{ route: that state's route }`, evidence on the hub |

Every suggestion's `from` is `{ route: <the start state's route> }`. Its `name` is the control or
dialog name, or `Explore <route>`. The evidence `detail` says what fired (the verb, `Step 3 of 3:
first submit button "Publish"`, the hub's betweenness and p90).

**Betweenness cadence.** Brandes betweenness (`betweenness()` in
`src/measure/leaves/connectivity.ts`, directed, on the traversable simple view) is O(V x E), so it
never runs per state. A pass runs once max(`suggest.betweennessEvery`, ceil(0.1 x V)) new states
have been recorded since the last one (`betweennessInterval` in `src/measure/suggest.ts`; V is the
graph's state count then), and once at the end of every session. Each pass is logged with its time
(`suggest: betweenness pass (25 new states) over 25 states in 1.0 ms: ...`).

Measured cost is about 14 ns x V x E: about 1 ms on the 28-state fixture, well under a second at a
few hundred states, about 3.4 s at 5,000 states (budget.hardMaxStates' cap) and about 65 s at
20,000 states with flayr's edge density. A fixed 25-state interval would run 800 passes on such a
crawl, about 5 hours of CPU in all. With the interval growing at 10% of the graph, a small crawl still passes exactly every 25
states (until 250 states), and the passes of a large crawl add up to about 6 times the final one.
The cadence is a pure function of the state count, so the same states in the same order give the
same passes (R2). Incremental Brandes was not chosen: it adds a lot of code, and the growing
interval already bounds the total.

### Ids and merge

- `id = sha256(canonical(to) + '|' + routePrefix).slice(0, 16)`. `canonical(to)` is the matcher as
  JSON with keys sorted recursively; a string route only lower-cased (as route matching compares
  it), every other string pattern passed through `normalizeName` (so counters and case fold: "Inbox
  (3)" and "Inbox (4)" are one id); `{ re }` objects kept as they are. Routes keep their digits and
  their full length: `normalizeRoute` already made numeric segments `:id`, so what digits remain
  name different places (`/wizard/step-1` and `/wizard/step-2`, `/reports/q1` and `/reports/q2` are
  different ids). This is the C6 amendment of the flow-suggester optimize round. `routePrefix` is the route prefix (C7, `routePrefixOf` with the crawl's base) of the evidence
  state. The nav landmark and the feature id never enter the id, so a nav change cannot re-key a
  suggestion and orphan its overlay status (R27), and the same target gets the same id at every
  viewport and in every re-crawl. `featureId` (the live feature approximation) is for display and
  grouping only.
- One target found by two rules, or on two states, is one suggestion: its evidence lists each
  (rule, state) once, in first-seen order, at most 5 entries. Merging never changes `name`, `from`,
  `to`, `featureId` or `firstSeenAt`.
- `score` = the sum over the distinct rules in the evidence of wizard 5, create-dialog 4,
  form-submit 3, verb 3, betweenness-entry 2, plus (evidence count - 1). The wizard's last-step
  Publish found by the wizard and form-submit rules scores 5 + 3 + 1 = 9. Ranking and any display
  cap happen at read time (`loadSuggestions`: score, then the earliest `firstSeenAt` across the
  set's members, then id); entries are never deleted.

### SEC MOD-9: crawled text is never pattern syntax

Accepted suggestions carry matchers built from crawled names, so every control and dialog name goes
through `literalText()` first: each `*` becomes a space ("Save * all" is suggested as `{ control:
{ role: 'button', name: 'Save all' } }`, which still matches the page it came from). The suggester
emits string patterns only, never `{ re }`, and every `from`/`to` passes the overlay's matcher
rules (`validateStateMatcher` with `allowRegex: false`). Routes are compared without the name fold,
so a betweenness-entry whose route holds `*` is skipped with a log line, and no suggestion is made
from a start route that holds one.

### Single writer, status in the overlay

The crawler is the only writer of `suggestions.json`: it rewrites the file atomically as soon as a
new id or new evidence appears and logs each new id (`  suggest <id> <name>`), and at the end of every
session it writes it once more and logs the suggester's time (`suggest: N suggestions (M new this
session); suggester X ms: rules Y ms, betweenness K passes Z ms`). On `--resume` it loads the file
first and only adds to it. The file has no status field: accepted, rejected and priority live in
the target overlay (`ARIADNE_HOME/targets/<target>/overlay.json`, `suggestionStatus` and
`acceptedFlows`), written by the CLI. The CLI and the UI never write `suggestions.json`.

### Config

```json
{ "suggest": { "enabled": true, "betweennessEvery": 25 } }
```

`enabled: false` turns the suggester off (no file, no log). `betweennessEvery` is a whole number
from 1 to 1,000,000. Both are part of `configHash` only where they differ from these defaults.

## Accept loop

`ariadne flows` (`src/cli/flows.ts`, flows-accept-cli) turns suggestions into flows through the
target's uncommitted overlay (`ARIADNE_HOME/targets/<target>/overlay.json`, docs/graph-schema.md).
The UI goes through the same command. Every write runs inside `overlay.lock` and replaces the file
atomically (`acceptSuggestion`, `rejectSuggestion` and `renameAcceptedFlow` in
`src/crawl/overlay.ts`); `suggestions.json` is only read.

| Subcommand | Takes | Does |
|---|---|---|
| `list` | `--set=<setId>` `[--status=new\|accepted\|rejected\|all]` | the set's suggestions (`loadSuggestions`), deduped by id across its members, each with the viewports that found it and its status (`new` when the overlay has none), ordered by score (highest first), then the earliest `firstSeenAt` of any member (earlier first), then id |
| `accept` | `--set=<setId>` `[--priority=<n>]` `-- <suggestionId>` | adds the flow `sugg-<first 8 hex>` (the suggestion's `name`, `from`, `to`; `fromSuggestion`, `priority`, `acceptedAt`) to `acceptedFlows` and sets `suggestionStatus[id]` to accepted. Accepting again updates the same entry (found by `fromSuggestion`, so a renamed flow keeps its new id); the same decision writes nothing |
| `reject` | `--set=<setId>` `-- <suggestionId>` | sets the status to rejected and removes the flow with that `fromSuggestion` |
| `rename` | `--target=<t>` `-- <flowId> <newId>` | gives an accepted flow a slug (person only) |
| `export` | `--target=<t>` `[--out=<file>]` | appends the accepted flows to a measure config (person only) |

The target comes from the set's `set.json`; the suggestion's fields from its members'
`suggestions.json`. A suggestion id is 16 lower-case hex characters and `--priority` an integer from
-100 to 100 (use `--priority=-3` for a negative one); anything else, and any unknown option, exits 2
with `invalid-config`. An unknown set, suggestion or accepted flow is `not-found` (exit 1). Every
subcommand prints the C11 envelope with `--json`.

**Live crawls and measure.** A running crawl re-reads the overlay at its next checkpoint: in
`--mode flows` and the flows phase of `--flows-first` the accepted flows join the walked flows and
their goal re-scores the frontier (a bounded or full crawl only records the new `overlayHash`, since
goals apply only to walked flows). `ariadne measure` merges the accepted flows (FlowDecl fields only)
into the measure config it resolves, after the file's flows; a file flow with the same id wins. A
set measure resolves it once, so every member is measured with the same flows even when someone
accepts while it runs. Staleness compares the measure config as measure would resolve it now with
`scores.json` `measureConfigHash`, the same way on the run page (`loadScores`) and in the list badges
(`listSnapshots`, `listCrawlSets`, `listRuns`). Scores measured with no measure config file are
compared with the built-in config plus the overlay's accepted flows, so an accept, a reject, a rename
or a changed accepted flow (name, `from`, `to`) reads as `measure-config-changed`. Scores measured
with a file are compared with the config they embed plus the overlay's accepted flows: the read
library does not re-read the file, so it cannot tell the file's flows from accepted ones, and only an
accept or a rename since the measure shows there; `measure --show` re-resolves the whole config and
also reports a reject or a changed flow. An overlay that cannot be read changes no badge. Priorities
(and an accept's `--priority`) never make scores stale.

**Rename.** `newId` must match `^[a-z0-9]+(-[a-z0-9]+)*$` (at most 64 characters), must not start
with `sugg-` or `auto:`, and must not be the id of a flow of `configs/<target>.measure.json` or of
another accepted flow. "The measure config" is every file measure could use for the target
(`measureConfigCandidates` in `src/measure/config.ts`, the rule `measureConfigFor` follows): the
`<target>.measure.json` next to the crawl config of each of the target's crawl sets, and
`configs/<target>.measure.json`. Ratings key on flow ids (R27), so a flow is renamed only while
`ARIADNE_HOME/ratings/<target>.jsonl` is absent or has no line whose `subjectId` is the old id; a
ratings file that is a symlink or holds a line that is not JSON refuses the rename too. Epic 1 has
no ratings file, so it always may. `fromSuggestion`, `priority` and the status are kept.

**Export** is the only path from the overlay into tracked config (design discussion §3b #8). It
reads `--out` (default `configs/<target>.measure.json` of the checkout), which must exist, be a
regular file and name the same target, appends every accepted flow it does not already hold,
sorted by id, with `fromSuggestion`, `priority` and `acceptedAt` stripped, validates the result
and replaces the file atomically (keeping its mode). A flow already there with the same id and the
same content is left alone (export twice adds nothing); the same id with other content is
`invalid-config` and nothing is written. The overlay is not changed. Review the diff and commit it.

**SEC MOD-2.** With `ARIADNE_CALLER=ui` (set by the UI on every spawn) `export` and `rename` exit 2
with `invalid-config` before anything is read or written. `list`, `accept` and `reject` take ids and
values only, never a path; the UI calls `flows accept --set=<setId> --priority=<n> --json -- <id>`.

**From the UI.** The Suggestions panel (`/sets/<setId>/suggestions`, ui-suggestions-panel) shows the
same rows as `flows list` (`loadSuggestions`) and offers Accept (with an optional priority), Reject
and "Accept instead" on a rejected one. Each is one `POST /api/flows`
`{action: 'accept' | 'reject', setId, id, priority?}`: the proxy guard (loopback Host, same Origin,
JSON), a 4096-byte body cap, then the route's own checks (action only accept or reject, setId a listed
crawl set, id 16 lower-case hex, priority an integer from -100 to 100 and only on an accept), each
refusal a 400 naming the field, all before any spawn. The route then runs
`flows accept --set=<setId> [--priority=<n>] --json -- <id>` or `flows reject --set=<setId> --json -- <id>`
through `runAriadne` (an argv array, no shell, `ARIADNE_CALLER=ui`); the UI's allowlist holds only those
two `flows` verbs. The answer carries the envelope's error code only, which the panel shows as designed
text. `export` and `rename` stay person-only CLI steps.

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
cheapest path is a fewest-hops path. A declared preset that fails the shared preset check
(`presetProblem`, see [Presets](#presets)) is a `ConfigError` naming the field, including constants
that only the engine reads, such as `klm.H`.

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

## Path selection and re-time

`buildFlowRecords(graph, states, cfg, opts)` (`src/measure/leaves/path-cost.ts`) is what
`ariadne measure` runs after the state leaves. It turns every flow of the snapshot into one C2
`FlowRecord` in the `flows` block of `scores.json`
([docs/measure.md](measure.md#flows)).

1. **The preset in force.** `presetInForce(cfg, viewport.class)`
   (`src/measure/engines/in-force.ts`) returns the preset and its name:
   `cfg.presets[cfg.presetFor[class]]` when the config declares it, else the built-in preset of that
   name, else `DEFAULT_PRESETS[DEFAULT_PRESET_FOR[class]]`. A target with no measure config lands on
   the last rule. A declared preset that fails `presetProblem` is a `ConfigError`. The name is what
   `timingLabel()` takes.
2. **Selection.** `resolveFlows` chooses each path with that preset, by the approximate step cost
   above. Path choice is unchanged by this step and is never repeated per engine.
3. **Re-time.** Every engine in `ENGINES` times the chosen `FlowPath` with the same preset, and
   `FlowRecord.timings[engine.id]` holds its `PathTiming`. There are two engines: [A](#engine-a)
   and [B](#engine-b-cogulator), in that order, and both get the same choice-time context. The
   engines in `ENGINES` are synchronous (`FlowEngine`), a recorded deviation from C5's async
   `PathCostEngine`; both forms of each engine call that engine's one `timePath`. An engine's
   exact time can rank two paths differently from the approximate cost that chose between them; the
   chosen path stays, because selection must not depend on an engine.
4. **Leaves.** The nine `path.*` leaves are read off the path
   ([docs/measure.md](measure.md#path-cost)): steps, clicks, typed characters, selects, scrolls,
   screens and branches are counts that no engine changes; `path.seconds` is `timings.A.seconds`;
   `path.fewestHops` is the flow's fewest-hops count.

An `inferred-from-href` step is counted and timed like any other click, and `inferred-from-href`
exits count towards `path.branches`: the traversable-edge rule above is the only one. So
`path.fewestHops` of an auto flow equals the target state's `levels.minSteps`.

A `not-found` flow keeps its record, with no path, no timing and `n/a` leaves that carry the reason.
An engine that throws fails `path.seconds` of that one flow.

**The measure config measure uses** is found in this order: `--measure-config <file>`; the
`<target>.measure.json` next to the crawl config of the snapshot's crawl set; `configs/<target>.measure.json`
of the checkout the CLI runs from (not the working directory); none. `configs/flayr.measure.json` is the committed one for flayr: the
two built-in presets written out, `presetFor` as `DEFAULT_PRESET_FOR`, `levelsK` 3 and no declared
flow yet. Because it sits next to the flayr crawl configs, a flayr crawl loads it too, and it is part
of that crawl's `configHash`.

## Engine A

Engine A (`src/measure/engines/klm.ts`, id `A`, version `klm@1`) times one resolved `FlowPath`. It
implements the C5 `PathCostEngine`: `time(path, preset)` returns
`{ seconds, operators, engine: 'A', version: 'klm@1' }`, where `seconds` is the sum of the operators
in order. It is the Keystroke-Level Model on pointer presets and a touch variant of it on touch
presets, with Fitts pointing computed from the stored control boxes, a scroll operator, and a choice
time per step. It never chooses or changes a path.

```ts
createKlmEngine(ctx: { choiceSec(stateId: string): number | null }): PathCostEngine
```

`time()` has no access to leaves, so the choice time comes in through `ctx.choiceSec`: the
[`items.choiceCostSec`](measure.md) page-scope raw value of the state, or `null` when that leaf is
not `ok`. For a joined flow, `choiceSec` must answer for the states of every segment's graph.

The engine is pure. It reads the path, the preset and `ctx.choiceSec` only, so the same inputs give
a deep-equal result, and the module imports nothing but types and the fold rule.

### Seconds are relative predictions

The constants below are borrowed from published studies of other people on other interfaces. A
flow's seconds are for comparing flows, viewports and versions with each other. They are not a
measurement of how long anyone takes (research brief §5, risk R18).

**Labelling rule.** Wherever a person sees these seconds, the label reads
`relative/predicted (A klm@1, <preset name>)`, for example `relative/predicted (A klm@1, mouse@1)`.
`timingLabel(timing, presetName)` builds it. A bare "seconds" or "time" label is never used.

### Reading flows in the UI

The Flows table (`/sets/<set-id>/flows`) and Flow detail (`/sets/<set-id>/flows/<flow-id>`) show
what measure wrote in `scores.json` (`flows`, `flowsError`), read through `src/read`; the UI computes
no timing, score or quantile.

- **Seconds.** Every seconds figure (the total, each subtotal, the operators' column, the table's "A
  seconds" column) carries the label above: `relative/predicted (A klm@1, <preset>)`, where the preset
  is the one in force for the member's viewport class under the measure config the scores were
  measured with (`flowTimingLabel` in `src/read`). Totals are rounded to 0.1 and operators to 0.01.
  No figure carries a bare "s".
- **Blocked last step.** A `to.control` flow ends on a control that is never pressed. Its thumbnail
  draws the control in the risky style (double outline, hatched), and the action reads
  "Blocked: never pressed (`<risk kind>`)", with the risk the crawler recorded (`form-submit`,
  `destructive`, ...). A joined flow can have such a step mid-path, at the end of a segment.
- **Seam.** A joined flow's steps are grouped under "Segment n · role `<role>`" (the role from the
  measure config). Between two segments a full-width band reads "role switch: declared seam, not
  crawled": the switch was declared, never walked. The total is the sum over every segment. A later
  segment's states come from another crawl set, so their rows show "No screenshot: this state is in
  another crawl set".
- **Not found.** A flow with no path at a member shows the "not found" badge, "No path matched this
  flow at `<viewport>`." and the reason measure recorded, with no thumbnails and no timings; its
  member tab says "not found".
- **Engine failure.** When engine A could not time a resolved flow (no `timings.A`, `path.seconds`
  failed), the total reads "Engine A could not time this path." and the step operators "not timed";
  the raw error is never shown.
- **Flows not measured.** When the whole flows pass failed (`flowsError`), the table shows "Flows not
  measured" with the kind of failure (a joined flow's other crawl set, the graph, the engine, or
  unexpected), never the raw message.
- **Partial crawls.** A path found in a partial crawl carries the note "This path was found in a
  partial crawl; a shorter one may exist."
- **Engine A and engine B (ui-engine-ab).** Both engines time the one stored path, so Flow detail
  compares two sets of constants on the same steps, not two paths. The total tile is three: Engine A,
  Engine B (each labelled `relative/predicted (<engine> <version>, <preset>)`, the version read from
  the stored timing, for example `B cogulator@e1fd3ff`) and Difference: "B − A = +2.6" to 0.1 with an
  explicit sign, "B / A = 1.14" to 0.01, "same path, two engines". The difference is text only, never a
  colour. A note under the tiles says what [D12](decisions.md#d12-cogulator-engine-b-spike-2026-11-23-cogulator-engine-b-spike)
  says: engine B is a check on engine A's constants, with no pointing geometry and A's scroll counts
  and choice time, so B − A is not a measurement. The steps table gains "B operators" and "B
  subtotal" beside A's, aligned by `Operator.step` only (B has its own operators: Look, Think, Point,
  Cognitive_processor, Click, and one Type for a whole value), each B operator with its note
  ("Look", "Click; blocked", "Type; 11 characters"); a step B has no operator for shows a dash. When
  a flow has no `timings.B` (scores written before engine B, or engine B failed on it) B's tile and
  cells read "engine B not measured", with no error; a failure recorded in `timingErrors` adds "Engine
  B could not time this path; engine A is unaffected.", never the raw reason. The Flows table's
  optional "B seconds (relative)" column (the column picker's Path group; in no preset's default)
  shows `timings.B.seconds` per member, coloured in the relative palette by its rank within each
  viewport (the read library's `flowQuantiles`, key `timings.B@flow`); it is not a leaf, so it has no
  curve and no score.

### Operators

Each operator is `{ op, seconds, step, note }`, and `step` is the index of its `PathStep`.

| Op | Meaning | Seconds |
|---|---|---|
| `M` | Mental preparation: one per step | `klm.M` |
| `CHOICE` | Choosing among what the step's `from` screen offers | `ctx.choiceSec(step.from)` |
| `SCROLL` | Scrolling the target into view | `scroll.perViewportSec` x viewports |
| `P` | Pointing with a mouse | Fitts, with `fitts.a` and `fitts.b` |
| `B` | Pressing or releasing the mouse button; a click is `B`, `B` | `klm.B` |
| `TAP` | One finger tap, pointing included (touch presets) | Fitts, with `tap.a` and `tap.b` |
| `H` | Moving the hand between mouse and keyboard | `klm.H` |
| `K` | One typed character | `klm.K` |
| `R` | Waiting for the next screen | `klm.R` |

### Operator order in a step

Every step emits, in this order: `M`; `CHOICE` when a choice time is available; `SCROLL` when the
target needs one; the action's operators; `R` when the step changes screen.

| Action | Pointer preset (`touch: false`) | Touch preset (`touch: true`) |
|---|---|---|
| click | `P B B` | `TAP` |
| type | `P B B H`, then one `K` per character of `action.value ?? ''`. An empty value: `P B B` only | `TAP`, then the `K`s |
| select | `P B B` (open the list), `P B B` (the option) | `TAP`, `TAP` |
| navigate | nothing | nothing |

- **M.** One `M` per step, and none inside a step: each step is one decision. This is a pinned
  simplification of the KLM placement heuristics (Card, Moran and Newell 1980, Rule 0 to Rule 4).
  A navigate step still has its `M`, and its `CHOICE` when one is available.
- **CHOICE.** When `choiceSec(step.from)` is a finite number >= 0 (0 included), a `CHOICE` with that
  value follows the `M`. Otherwise there is no `CHOICE` and the step's `M` carries the note
  `choice n/a`.
- **H.** Typing leaves the hand on the keyboard. The next `P` on a pointer preset, in a later step,
  is preceded by an `H` back to the mouse. The `H` comes directly before the `P`, after any
  `SCROLL`. A type step whose value is empty or null types nothing, so the hand stays on the mouse:
  it emits neither `H` of the pair and no `K`. A touch preset never emits `H`.
- **R.** Emitted when `to !== null && to !== from`, with `klm.R` seconds, even when that is 0.
- **Blocked steps.** A blocked step (`to: null`) is a press the crawl mapped but never made. The
  person still makes it, so its operators are emitted in full, and its `B` operators (or its `TAP`)
  carry the note `blocked`. No `R` follows. In a joined flow a blocked press ends each segment that
  has one, so it can be in the middle of the path; the steps after it are timed as usual.
- **Seams.** At each step index in `path.seams`, the pointer goes back to the viewport centre and
  the hand back to the mouse, as at the start of the path. The seam itself emits no operator: the
  role switch is declared, never timed.

Notes are `scroll N viewports` (on `SCROLL`; the wording is the same for N = 1), `choice n/a` (on
`M`), `blocked` (on `B` and `TAP`), `no box` (on `P` and `TAP`, below), or `null`. A `TAP` that is
both blocked and without a box carries `blocked`.

### Pointing (Fitts)

```
seconds = a + b * log2(D / W + 1)
```

This is the Shannon form of Fitts's law (MacKenzie 1992). `fittsSeconds(a, b, D, W)` computes it.

- **W** is the smaller side of the control's box, `min(box.width, box.height)`, never less than 1 px.
- **D** is the straight-line distance in CSS px from the pointer to the centre of the target's box,
  in viewport coordinates.
- **The pointer** starts at the viewport centre, `(width / 2, height / 2)`. After each press it is
  at that target's viewport position, and it stays there across steps. A navigate step does not
  move it.
- **Select.** An option's box is not stored. The second press uses the fixed geometry
  `D = 2 * box.height`, `W = box.height` (1.58 bits for any box), and the pointer stays on the
  select control.
- **No box.** When a step has no stored control (`control: null`), each press costs the 2-bit
  estimate `a + 2 * b`, the same `Pbar` that [flow resolution](#the-approximate-step-cost) prices
  with. The operator carries the note `no box`, no `SCROLL` is emitted and the pointer does not move.

With no choice time and no box, a step's seconds equal `approxStepCost` plus, for a typed step on a
pointer preset, the `H` that the approximate cost leaves out.

### Scroll

Boxes are in page coordinates, and every step is timed from the top of its `from` page.

- A target needs a `SCROLL` when it is outside the fold under the one pinned rule (`inFold`,
  `src/measure/leaves/fold.ts`) and its box starts at or below the viewport's bottom edge.
- `scrollViewports(box, viewport)` is `ceil((box.y + box.height - viewport.height) / viewport.height)`,
  at least 1. The operator costs that many times `scroll.perViewportSec`.
- After the scroll, the target is taken to sit at the viewport's vertical centre: its viewport
  position is `(box.x + box.width / 2, viewport.height / 2)`. Fitts distance is measured to that
  point, and the pointer rests there afterwards.
- A control that is outside the fold but starts above the bottom edge (hidden, or off to the right)
  gets no `SCROLL`, because scrolling down would not bring it into view.
- Scroll position is not carried from one step to the next, even when both are on the same state.
  This is pinned for `klm@1`. A `klm@2` should carry the scroll position between consecutive steps
  on the same state, so that two targets near each other below the fold cost one scroll, not two.

### Presets

A preset is a C5 `EnginePreset`. The built-in ones are `DEFAULT_PRESETS`, and `DEFAULT_PRESET_FOR`
names one per viewport class: desktop `mouse@1`, tablet `touch@1`, mobile `touch@1`, custom
`mouse@1`. Both are frozen. **A preset's name carries its version: changing any value means a new
name (`mouse@2`)**, so a stored label always says which constants produced a number.

| Constant | `mouse@1` | `touch@1` | Source |
|---|---|---|---|
| `touch` | false | true | |
| `klm.K` | 0.28 s | 0.28 s | Card, Moran and Newell 1980: one keystroke, average non-secretary typist (40 wpm). Used for on-screen keyboards too, without a touch source. |
| `klm.B` | 0.1 s | 0.1 s (never emitted) | Kieras 2001: mouse button press or release; a click is `B B`, 0.2 s. Card, Moran and Newell 1980 define no `B` operator. |
| `klm.H` | 0.4 s | 0.4 s (never emitted) | Card, Moran and Newell 1980: homing the hands on the keyboard or another device. |
| `klm.M` | 1.35 s | 1.35 s | Card, Moran and Newell 1980: mental preparation. |
| `klm.R` | 0 s | 0 s | Card, Moran and Newell 1980 define R(t) as system response time, a parameter of the system. Response time is not stored in the graph, so it is pinned at 0. |
| `fitts.a`, `fitts.b` | 0.37 s, 0.13 s/bit | the same (not used) | Cockburn, Gutwin and Greenberg 2007, p. 631: mouse pointing, Shannon form. The same paper as `CHOICE`. |
| `tap.a`, `tap.b` | 0.2922 s, 0.0524 s/bit (not used) | 0.2922 s, 0.0524 s/bit | Bi, Li and Zhai 2013: the fit of the Shannon form on the nominal target width, 2D targets. Their targets were small, 2.4 to 7.2 mm, so larger controls are outside the fitted range. |
| `scroll.perViewportSec` | 1.0 s | 1.0 s | **Unsourced default.** The form, time linear in the distance scrolled, follows Andersen 2005; Hinckley and others 2002 found instead that scrolling to a known target follows Fitts' law, so the form itself is open for calibration. The value is a placeholder that Epic 2 calibrates against ratings. |
| `choice.model` | `cockburn-2007` | `cockburn-2007` | Cockburn, Gutwin and Greenberg 2007. The constants `CHOICE_A` = 0.24 s and `CHOICE_B` = 0.08 s/bit live once, in `src/measure/leaves/items.ts`; the engine receives the computed value and holds no copy. See [docs/measure.md](measure.md), "Choice cost". |

An unsourced default is a pinned value for which no published calibration was found. It keeps the
predictions comparable with each other and says nothing about real durations.

The Fitts form itself, `a + b * log2(D / W + 1)`, is the Shannon formulation (MacKenzie 1992).

**Touch.** Replacing `P B B` with a single tap operator follows the Touch-Level Model (Rice and
Lartigue 2014). Never emitting `H` on touch, and pricing a tap with the Bi, Li and Zhai nominal-width
fit instead of their full FFitts model (which adds a term for the finger's own imprecision), are
this engine's pinned choices.

**Preset checks.** One validator, `presetProblem(preset)` in `src/measure/engines/preset.ts`,
decides whether a preset is usable. `touch` must be a boolean. The five `klm` values and
`scroll.perViewportSec` must be finite and >= 0. The pointing pair of the preset's mode (`fitts`
when `touch` is false, `tap` when true) needs `a` >= 0 and `b` > 0; the other pair is not checked.
Flow resolution's `stepPreset` reports a failure as a `ConfigError` (`presets.<name>: <field> …`),
and `time()` rejects with a `TypeError` carrying the same field message. Both call the one
function, so a preset that flow resolution accepts never makes engine A throw.

**Which preset a flow is timed with.** Flow resolution prices steps with
`cfg.presets[cfg.presetFor[viewport.class]]`, and with unit costs when the config declares none.
Engine A always needs a preset. Measure gives both the same one, the preset in force
(`presetInForce`, below), so a path is chosen and timed with the same constants.

### Modelling notes

- **M and CHOICE may double-count.** Cockburn, Gutwin and Greenberg present the Hick-Hyman decision
  time as their model's account of deciding, where KLM would place an `M`. Emitting both `M` and
  `CHOICE` in every step may therefore count one decision twice. It is pinned for `klm@1` and
  flagged for calibration in Epic 2; the operator breakdown keeps the two apart, so either can be
  dropped or re-weighted without re-timing.
- **Scroll position** is not carried within a state (see [Scroll](#scroll)); `klm@2` should carry it.

### Sources

Titles, authors, venues and pages were checked against the Crossref record of each DOI on
2026-11-23, and the constants against the papers in the execution review of this story.

- Card, S. K., Moran, T. P. and Newell, A. (1980). The keystroke-level model for user performance
  time with interactive systems. *Communications of the ACM* 23(7), 396-410.
  <https://doi.org/10.1145/358886.358895>
- Kieras, D. (2001). *Using the Keystroke-Level Model to Estimate Execution Times*. University of
  Michigan; the 2001 version of the guide.
  <http://www-personal.umich.edu/~kieras/docs/GOMS/KLM.pdf> (on 2026-11-23 this address redirected
  to a university sign-in page, so the text was not re-read).
- MacKenzie, I. S. (1992). Fitts' law as a research and design tool in human-computer interaction.
  *Human-Computer Interaction* 7(1), 91-139. <https://doi.org/10.1207/s15327051hci0701_3>
- Cockburn, A., Gutwin, C. and Greenberg, S. (2007). A predictive model of menu performance.
  *Proceedings of CHI 2007*, 627-636. <https://doi.org/10.1145/1240624.1240723>
- Bi, X., Li, Y. and Zhai, S. (2013). FFitts law: modeling finger touch with Fitts' law.
  *Proceedings of CHI 2013*, 1363-1372. <https://doi.org/10.1145/2470654.2466180>
- Rice, A. D. and Lartigue, J. W. (2014). Touch-level model (TLM): evolving KLM-GOMS for touchscreen
  and mobile devices. *Proceedings of the 2014 ACM Southeast Regional Conference*, 1-6.
  <https://doi.org/10.1145/2638404.2638532>
- Andersen, T. H. (2005). A simple movement time model for scrolling. *CHI '05 Extended Abstracts*,
  1180-1183. <https://doi.org/10.1145/1056808.1056871>
- Hinckley, K., Cutrell, E., Bathiche, S. and Muss, T. (2002). Quantitative analysis of scrolling
  techniques. *Proceedings of CHI 2002*, 65-72. <https://doi.org/10.1145/503376.503389>

## Engine B (Cogulator)

Engine B (`src/measure/engines/cogulator.ts`, id `B`, version `cogulator@e1fd3ff`) times the same
resolved `FlowPath` as a [Cogulator](https://github.com/Cogulator/Cogulator) GOMS model: it writes
the path out as the model a Cogulator user would write and adds up Cogulator's operator times. The
times are a copy of eleven rows of Cogulator's operator table
(`src/measure/engines/cogulator-operators.ts`, Apache-2.0, attributed there and in
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)); the version is `cogulator@` plus the first
seven characters of the commit they were copied from. Cogulator itself is not a dependency and
does not run. Why: [decisions D12](decisions.md#d12-cogulator-engine-b-spike-2026-11-23-cogulator-engine-b-spike).

```ts
createCogulatorEngine(ctx: { choiceSec(stateId: string): number | null }): PathCostEngine   // C5, async
timeCogulator(path, preset, ctx): PathTiming                                                // what measure calls
cogulatorModel(path, preset, ctx): CogulatorLine[]                                          // the model, with each line's ms
```

`seconds` is the sum of the model's operator times, added in whole milliseconds. The model is one
serial thread with no working-memory chunks, and for such a model that sum is what Cogulator's own
processor reports. The engine is pure and synchronous: the same inputs give a deep-equal result,
and it imports only types, the fold rule, engine A's scroll rule, the preset validator and the
table, so it is safe to reach from `src/read`.

**B is a check on A's constants, not an independent model.** It walks the same steps as A, takes
its scroll counts from A's [scroll](#scroll) rule and its choice times from the same
`ctx.choiceSec`, and has no geometry: Point and Touch cost the same whatever the distance and the
size of the target. What differs is the per-operator times, which are Cogulator's fixed ones. Read
B - A as "how much the answer moves under another published set of constants", never as two models
agreeing or disagreeing about a design.

**Label.** The same rule as engine A: `relative/predicted (B cogulator@e1fd3ff, <preset name>)`,
built by `timingLabel()`.

**Cost.** About 0.02 ms per 10-step flow on dragon, so under half a second at the auto-flow cap of
200,000 steps ([Caps](#caps)). (Wrapping the real Cogulator processor measured about 2.9 ms per
10-step flow, roughly 50 s at the cap; one of the reasons it is not wrapped.)

### The model of a step

On a mouse preset, in this order:

| Cogulator operator | C5 op | Seconds | When |
|---|---|---|---|
| Look | `M` | 0.55 | Once per press; noted `Look; choice n/a` when the step has no choice time |
| Think | `CHOICE` | `ctx.choiceSec(step.from)`, to the millisecond | When there is a choice time |
| Swipe | `SCROLL` | 0.17 each | One per viewport scrolled, by engine A's [scroll](#scroll) rule |
| Hands | `H` | 0.45 | Before Point when the hand is on the keyboard; before Type |
| Point | `P` | 0.95 | The press |
| Cognitive_processor | `M` | 0.07 | Verifying the cursor is over the target |
| Click | `B` | 0.32 | The press; noted `Click; blocked` on a blocked step |
| Type | `K` | 0.28 x characters | A type step with a non-empty value: one operator for the whole value |
| Wait | `R` | `klm.R` | When the step changes state (`to` is neither null nor `from`) |

On a touch preset, Touch (`TAP`, 0.49) replaces Point, Cognitive_processor and Click, Tap (`TAP`,
0.45 x characters) replaces Hands and Type, and there is no Hands. A select presses twice (the
control, then the option), each press with its own Look. A navigate step is Look, Think and Wait. A
control with no stored box is pressed without a scroll. The hand is off the keyboard at the start
and at every seam, and a blocked press in the middle of a joined path is timed and marked, as in
engine A.

Think and Wait are written with an explicit `(n ms)`, which in Cogulator replaces the operator's
table time (1250 and 1000 ms), so those two table values are never charged.

Every `note` starts with the Cogulator operator's name, then `; ` and a detail when there is one
(`Type; 5 characters`, `Swipe; scroll 1 of 2 viewports`, `Wait; system response`). Look and
Cognitive_processor have no C5 op of their own and are `M`.

Labels in the model are generated (`target 3`; a typed value is `x` repeated to its length), so the
model is valid Cogulator text whatever the app's control names, URLs and typed values hold.

### What it reads of the preset

`touch` and `klm.R`. The preset must still pass `presetProblem`, so a preset engine A refuses is a
`TypeError` from B as well. `klm.K`, `klm.B`, `klm.H`, `klm.M`, `fitts`, `tap`,
`scroll.perViewportSec` and `choice.model` are ignored: those times are Cogulator's.

### Failures

A choice time or `klm.R` above 99.999 s is a `RangeError`: one Cogulator time modifier holds 0 to
99,999 ms. Measure then leaves `B` out of that flow's `timings`, logs
`<snapshot id>: flow <flow id>: engine B gave no timing (<why>)` and records the reason in
`scores.json` `timingErrors` ([docs/measure.md](measure.md#flows)). Engine A, the leaves and the
other flows are unaffected.

### Checking it against Cogulator

`npm test` pins every number of the table and of the step model, but it cannot tell whether they
are still Cogulator's. `spikes/cogulator-engine-b.ts` can: it runs Cogulator's real processor from
a clone on the same models and fails if a row, a line's milliseconds or a total differs. Run it
when the table or the step model changes; the commands are at the top of the script and in D12.
