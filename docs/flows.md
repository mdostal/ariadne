# Flows

A flow is a task a person does in the app, declared in the target's measure config
(`configs/<target>.measure.json`) as a start, an optional series of stops and a goal. Each is a
**state matcher**. This page covers the matcher rules (contract C4: `src/measure/matcher.ts` and
`src/measure/config.ts`). Flow resolution and path costs are documented with the stories that
add them.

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
- a joined flow with fewer than 2 segments, or a seam other than `role-switch`;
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
