# Measure

Measure is the second stage. It reads a v2 snapshot (`graph.json`), measures every registered
**leaf** on every state, resolves and times every flow, and writes the raw values next to the snapshot:

- `scores.json`: the member scores file (contract C2). It is canonical.
- `scores.sqlite`: a queryable mirror of it.

```sh
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id>           # re-measure, then print the ranking
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id> --show    # print the ranking from scores.json
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id> --json    # CliEnvelope on stdout
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id> --measure-config configs/<target>.measure.json
```

`measure <run-dir>` always re-measures and overwrites both files. `--show` reads the existing
`scores.json` and refuses it when it is stale (below). Both print the states ranked by
`items.controls` at page scope, highest first (ties: route ascending, then state id), read back
through `src/read/scores.ts` (`readScoresFileAtPath`, `rankStates`). `--top N` (default 20) limits the list.
The `…AtPath` readers take the run directory the person typed, so they are not exported from
`src/read/index.ts`, whose exports take ids only (the UI imports only that file).
`--json` prints one C11 envelope: `{ "ok": true, "data": { "snapshotId", "ranking" } }`, or
`{ "ok": false, "error": { "code", "message" } }` with a non-zero exit. Error codes:

| Code | When |
|---|---|
| `not-found` | the run directory has no `graph.json` (a running crawl has only `checkpoint.json`), or `--show` finds no `scores.json` |
| `stale-graph` | `--show` and the scores need a re-measure (`graph-changed`, `measure-config-changed`, `measure-version-changed`), or `scores.json` has another `scoresVersion` |
| `invalid-config` | bad arguments (exit 2); a measure config that is unreadable, invalid, for another target, or declares a preset an engine cannot use (exit 1); a `graph.json` that is not valid JSON or has another `schemaVersion` (exit 1) |
| `internal` | anything else |

Measure never takes the crawl lock (D4 amended: only crawls lock), so it can run while a crawl is
running. It measures a finished `graph.json` only.

`ariadne measure [--measure-config <file>] [--json] --background -- <run-dir|set>` runs the same
measure as a job (ui-measure-action): it prints `{ ok, jobId }` at once and a detached worker does the
work, reporting progress and honouring a cancel between states, flows and members; scores files are
written only at the end. The job's file, log and limits are in docs/graph-schema.md ("Jobs registry").

## Crawl sets and scores-set.json

```sh
scripts/env.sh npx tsx src/cli.ts measure runs/sets/<set-id>           # by set directory
scripts/env.sh npx tsx src/cli.ts measure <set-id>                     # by id, under the runs root (ARIADNE_RUNS, else ./runs)
scripts/env.sh npx tsx src/cli.ts measure <set-id> --json              # { ok, data: { setId, members, skipped } }
```

`measure` takes a crawl set (`runs/sets/<setId>/set.json`, C10, see
[graph-schema.md](graph-schema.md#crawl-sets-runssetssetidsetjson-c10)) as well as a run directory. The
argument is a set when it is a directory that holds `set.json` (it must sit at
`<runs root>/sets/<setId>`, and its runs root is two levels up), or when it is not a directory and is
a set id (`SET_ID_RE`), resolved under the runs root from `src/paths.ts`. Anything else is a run
directory, measured exactly as above. `measureSet()` in `src/measure/index.ts` then:

1. reads `set.json` through the descriptor-checked reader (`readCrawlSetManifest`, `src/read/sets.ts`);
2. measures every crawled member with the member measure (`scores.json` + `scores.sqlite` in its run
   directory, always re-measured; there is no skip-if-fresh, staleness is read-time). The run
   directory is `<runs root>/<snapshotId>`; the manifest's `runDir` string is ignored. Its
   `graph.json` is read through the descriptor-checked reader anchored at the runs root, the read
   library's rule: nothing below the runs root may be a symlink;
3. writes `runs/sets/<setId>/scores-set.json` atomically (temp file + rename, mode 0600).

One `measuredAt` is used for the whole run: the set file and every member `scores.json` carry it.
A member is skipped, left out of the set file and logged on stderr as `skipped <viewportName>: <why>`
when:

- it has no snapshot yet (`not crawled`: a `pending` member);
- its snapshot id repeats an earlier member's;
- its run directory resolves outside the runs root, is itself a symlink (an alias of another
  member's directory would otherwise be measured twice and listed under a name the read library
  refuses), or reaches `graph.json` through a symlink;
- it has no `graph.json` yet (a member whose crawl is running or was interrupted has only
  `checkpoint.json`);
- its `graph.json` is another snapshot (`snapshot.id` is not the member's snapshot id) or belongs to
  another crawl set (`snapshot.crawlSet` is set and is not this set's id).

Skips do not fail the command (exit 0). A set directory that resolves outside the runs root is
`not-found`.
`--show` takes a run directory only. Measure takes no lock here either.

Errors with `--json`: `not-found` when there is no `set.json` for the id, `invalid-config` when
`set.json` is malformed (or a `set.json` directory is not at `<runs root>/sets/<setId>`), when a
member's `graph.json` is not valid JSON or has another `schemaVersion` (exit 1; nothing is written,
since every member is measured before any file is), and for bad arguments (exit 2), `internal`
otherwise. The success envelope is
`{ "ok": true, "data": { "setId", "members", "skipped" } }`: `members` as in the set file,
`skipped` as `{ viewportName, reason }[]`.

### scores-set.json (C2 `SetScoresFile`, `scoresVersion` 1)

```ts
interface SetScoresFile {
  scoresVersion: 1; setId: string; measuredAt: string;
  members: { snapshotId: string; viewportName: string; viewportClass: ViewportClass;
             scoresHash: string; graphHash: string }[];
  sameRoute: Record<string, Record<string, string[]>>;      // same-route key -> snapshotId -> state ids
  featureCompleteness: Record<FeatureId, Record<string, CoverageCounts>>;
}
```

| Field | Meaning |
|---|---|
| `members` | The measured members, in manifest order. `snapshotId` and `viewportName` come from `set.json`; `viewportClass` is the measured snapshot's (`scores.json`). |
| `scoresHash` | sha256 hex of the member's `scores.json` bytes as written (`scoresJsonText`). |
| `graphHash` | sha256 hex of the member's `graph.json` bytes (the same rule as `ScoresFile.graphHash`). A reader compares both hashes with the files to tell that the set file is stale. |
| `sameRoute` | The cross-viewport same-route index (below). |
| `featureCompleteness` | FeatureId -> member snapshot id -> CoverageCounts: each measured member's `app.completenessByFeature` entry (from that member's `features.json`, see [Coverage](#coverage)), keyed by its snapshot id; the UI maps snapshot id to viewport name through `members`. A member with no usable `features.json` adds nothing, so it is `{}` when no member has one. It is always present, so readers never branch on its absence. |

Like `scores.json`, the set file is raw: no curves name and no scores. `setScoresFileError()` in
`src/measure/scores.ts` checks a parsed file against the shape (exact keys, sha256 hashes, sorted
state id lists that name members only). Types: `src/measure/scores.ts`.

### The same-route key

States of different members show "the same screen" when they share a same-route key:

```
`${route}|${[...dialogs].sort().join(',')}|${[...selectedTabs].sort().join(',')}`
```

e.g. `/pricing||Yearly` (route `/pricing`, no dialog, tab `Yearly` selected) or `/||` (route `/`, no
dialog, no tab). Sorting makes it independent of the order the collector listed dialogs and tabs in.
`sameRoute[key]` has one entry per member that has at least one state with that key, listing all of
that member's state ids for it; a member with none has no entry. Every key of every member is listed,
including keys only one member has. Keys, snapshot ids and state id lists are in ascending code-unit
order, so the same members always give the same bytes. The rule lives in one pure module,
`src/measure/same-route.ts` (`sameRouteKey`, `buildSameRoute`; type-only imports), which the read
library's `sameRoute()` (C11) uses too, so the two never drift apart. The UI's viewport switcher reads it
through `sameRoute()`, which returns this index's entries for one state, from `scores-set.json` when
every member `graphHash` matches the current `graph.json` and from `buildSameRoute` otherwise. The key does not escape `,` or
`|`, so a dialog or tab name that contains one can make two different states share a key; the index
then lists both.

## scores.json (member file)

Raw values only. There is no curves name, no leaf score, no family score and no complexity value:
scores are applied at read time (C3), so a new curves version re-grades without a re-measure and
never makes this file stale.

```ts
interface ScoresFile {
  scoresVersion: 1; snapshotId: string; crawlSet: string | null; viewportClass: ViewportClass;
  graphHash: string;                       // sha256 of the graph.json bytes
  measureConfigHash: string; measureConfig: ResolvedMeasureConfig;
  measureVersion: string;                  // leaf-extraction code version, e.g. 'measure@2'
  registryVersion: number;                 // leaf registry version at measure time
  measuredAt: string;                      // ISO 8601
  states: Record<string, {                 // key: state id (signature)
    route: string; title: string; coverage: Coverage;
    leaves: Record<LeafId, Partial<Record<LeafScope, LeafValue>>>;
  }>;
  flows: Record<FlowId, FlowRecord>;       // one per flow, see "Flows" below
  flowsError?: string;                     // only when the flows pass failed as a whole (flows is then {})
  timingErrors?: Record<FlowId, Record<string, string>>;   // only when an engine failed on a flow: flow id -> engine id -> why
  results?: Record<string, ResultRecord>;  // only when the run has a results.json: digest flow name -> result goal outcome (raw values)
  app: { leaves: Record<LeafId, LeafValue>; completenessByFeature: Record<FeatureId, CoverageCounts> };
}
interface LeafValue { value: number | null; status: 'ok' | 'n/a' | 'failed'; coverage: Coverage | null; error: string | null }
```

`results` (additive to C2) copies the crawler's result-goal probe (`results.json`, docs/measures.md
"Result goals") as raw values per digest flow: `{ status, signal, steps, routeSteps, resultMs,
timeToResultMs, reason }`, steps counting the final press, times in ms. It has no curve: the digest
flags slow results (`measure.thresholds.flow.resultMs`) and the chart shows them.

The types are in `src/measure/scores.ts`, verbatim from C2. `value` is in the leaf's unit and is
null unless `status` is `'ok'`. `coverage` is set only by structural leaves. A leaf that throws on a
state gets `{ value: null, status: 'failed', error: <message> }` for each of its scopes on that
state; the other leaves and the rest of the run go on. `error` is otherwise null, except on a structural `n/a`
that needs a reason beyond its coverage (the suspected reach failure under
[Connectivity](#connectivity)). A structural family that throws makes each of its leaves `failed`
on every state and in the app block.

**State coverage** (`states[id].coverage`) and **completeness by feature**
(`app.completenessByFeature`) follow the one coverage rule; see [Coverage](#coverage) below.

**Measure config.** `measureConfig` is the config measure used (C2 `ResolvedMeasureConfig`), and
`measureConfigHash` is the sha256 of its canonical JSON (sorted keys) without `sourcePath`, so moving
the file never changes the hash. Measure takes the first of these that applies:

1. `--measure-config <file>` (`MeasureOptions.measureConfigPath`);
2. `<dir of the crawl config>/<target>.measure.json`, when the snapshot is a member of a crawl set
   and that file exists. The crawl config path is `configPath` in the set's `set.json`. A crawl with
   that config loads the same file ([docs/flows.md](flows.md));
3. `configs/<target>.measure.json` of the checkout the CLI runs from, when it exists (CLI only:
   `MeasureOptions.configsDir`). It is found from the CLI's own location, never from the working
   directory, so a measure started by the UI finds the same file as one typed in a shell;
4. none.

A file is validated by `loadMeasureConfig` and must name the snapshot's target. If it does not, or it
is unreadable, measure fails with `invalid-config` and writes nothing. For a crawl set this is
checked before any member is re-measured. With a file, `measureConfig` holds its `flows`, `presets`,
`presetFor` and `levelsK`, and `sourcePath` is the file's absolute path. With none it is the pinned
default: `{ measureConfigVersion: 1, target, sourcePath: null, flows: [], presets: {},
presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' }, levelsK: 3 }`. The
default has not changed since the first measure, so files written before flows were measured keep
their hash.

Then the target overlay's accepted flows (`ARIADNE_HOME/targets/<target>/overlay.json`,
`acceptedFlows`, written by `ariadne flows accept`) are appended to `flows`, FlowDecl fields only; a
flow of the file with the same id wins (flows-accept-cli). With no accepted flow nothing changes,
so the hashes above stay. An overlay that fails validation is `invalid-config`. A set measure
resolves the config once, before any member, and measures every member with it. The read library's
staleness (`loadScores` and the list badges alike) adds the overlay's current accepted flows the same
way: with no file to the default, with a file to the config the scores embed ([docs/flows.md](flows.md),
"Accept loop", for what each case can and cannot see).

**The preset in force** (`presetInForce`, `src/measure/engines/in-force.ts`) chooses and times the
flows of a snapshot. It is `presets[presetFor[<viewport class>]]` when the config declares that
preset; else the built-in preset of that name (`mouse@1`, `touch@1`); else the built-in default of
the viewport class (`DEFAULT_PRESET_FOR`: desktop and custom `mouse@1`, tablet and mobile
`touch@1`). So the default config, whose `presetFor` says `none`, measures with the built-in
presets. A declared preset with a constant an engine cannot use is `invalid-config`.

### Flows

`flows` holds one C2 `FlowRecord` per flow of the snapshot, keyed by flow id: the declared flows in
config order (config and joined), then one `auto:<stateId>` flow per non-start state in discovery
order. Flow resolution ([docs/flows.md](flows.md#flow-resolution)) picks the path; measure times it
and reads the [Path cost](#path-cost) leaves off it.

```ts
interface FlowRecord {
  id: FlowId; name: string; kind: 'auto' | 'config' | 'joined'; status: 'resolved' | 'not-found';
  path: FlowPath | null; fewestHops: number | null;
  leaves: Record<LeafId, LeafValue>;       // the nine path.* leaves, scope 'whole'
  timings: Record<string, PathTiming>;     // engine id -> timing: 'A' and 'B'
}
```

- **Resolved.** `path` is the C5 `FlowPath` (each step holds a copy of its action and control),
  `fewestHops` is the unweighted hop count, `timings.A` is engine A's `PathTiming`
  (`engine: 'A'`, `version: 'klm@1'`, with its operator list), `timings.B` is engine B's on the
  same path (`engine: 'B'`, `version: 'cogulator@e1fd3ff'`;
  [docs/flows.md](flows.md#engine-b-cogulator)) and every `path.*` leaf is `ok`. A scores.json
  written before engine B existed has no `timings.B`.
- **Not found.** `path` and `fewestHops` are null, `timings` is `{}` and every `path.*` leaf is `n/a`.
  `FlowRecord` has no error field, so the reason flow resolution gave (the matcher that matched
  nothing, the control that was never pressed, the segment config, a cap) is in each leaf's `error`.
- **A timing that fails.** An engine that throws, or returns seconds that are not finite, is left out
  of `timings`. The reason is logged as `<snapshot id>: flow <flow id>: engine <id> gave no timing
  (<why>)` and recorded in `timingErrors[flowId][engineId]` (additive to C2, present only when some
  engine failed; `scores.json` only, like `flowsError`). When it is engine A, `path.seconds` is also
  `failed` with the message. The other engine, the other leaves of that flow, and every other flow,
  are unaffected, and measure still exits 0.
- **Coverage.** Every `path.*` leaf carries the coverage flow resolution reports for the flow: the
  coverage of the graph searched, or of all the segments' graphs for a joined flow. On anything but
  `complete`, a resolved path is the cheapest found so far and a `not-found` goal may still exist.

Seconds in a timing are relative predictions, never measured time. Show them only with
`timingLabel()` and the name of the preset in force ([docs/flows.md](flows.md#seconds-are-relative-predictions)).

If the flows pass fails as a whole for a reason other than the config, measure still writes every
state and app leaf, writes `flows: {}`, and records the reason in `flowsError` (a string, additive to
C2, present only in this case), so a reader can tell "not measured" from "no flows". The same reason
is logged as `<snapshot id>: flows not measured (<why>)`. `flowsError` is in `scores.json` only;
`scores.sqlite` has no column for it.

A joined flow is measured on the members crawled with its first segment's config, and only when the
snapshot is a member of a crawl set (the set's `configPath` says which config that is). Its later
segments are read from the most recent crawl set of each segment's config under the same runs root.

## Staleness

Checked at read time (`staleness()` in `src/measure/scores.ts`, `scoresStalenessAtPath(runDir)` in
`src/read/scores.ts`). The first reason that applies wins:

| Reason | Test | Meaning |
|---|---|---|
| `graph-changed` | sha256 of the current `graph.json` bytes differs from `graphHash` (e.g. after `crawl --resume`) | re-measure required |
| `measure-config-changed` | the current measure config hash differs from `measureConfigHash` (see below) | re-measure required |
| `measure-version-changed` | `MEASURE_VERSION` differs from `measureVersion` (e.g. a file from before `measure@2`, coverage-flags) | re-measure required |
| `leaves-added` | `registryVersion` is older than the registry's | still valid; newer leaves are absent |

**The current measure config.** The target is read from graph.json, never from scores.json's own
`measureConfig.target`. For scores measured with no measure config file (`sourcePath` null), the
current config is the pinned default of that target. For scores measured with a file, it is the
embedded `measureConfig`, re-hashed: it must still name the snapshot's target and match
`measureConfigHash`. The read library opens no file outside its roots, so it does not re-read the
measure config file, and an edit to it does not show there. `measure --show` does re-check
(`measureConfigChanged` in `src/measure/index.ts`): it finds the config as measure would, or re-reads
the embedded `sourcePath`, and reports `measure-config-changed` when the file was edited, added,
removed or is no longer valid. The embedded path comes from a data file, so it is opened only when it
is absolute, is named `<target>.measure.json`, and `lstat` shows a regular file of at most 1 MiB
(`MAX_EMBEDDED_CONFIG_BYTES`). A symlink, FIFO, device, larger file or other name reads as
`measure-config-changed` without being opened. So scores measured with `--measure-config` on a file
of another name need `--measure-config` again on `--show`.

`--show` refuses the first three (`stale-graph`, no ranking) and prints the ranking with a warning on
stderr for `leaves-added`. Re-running `measure <run-dir>` clears every reason.

**`measureVersion` vs `registryVersion`.** `MEASURE_VERSION` (`src/measure/scores.ts`) changes only
when the code that extracts an existing leaf changes, because old values may then be wrong. Adding a
leaf bumps `registryVersion` (`src/measure/leaves/registry.ts`) instead: older files keep their
values, show `leaves-added`, and the new leaf reads as "not measured" until a re-measure.
`measure@2` (coverage-flags) moved coverage extraction to `src/measure/coverage.ts` and fills
`app.completenessByFeature`, so every `measure@1` file is `measure-version-changed`.

## Coverage

How much of each state the crawl explored, computed from three stored snapshot facts only:
`State.explored`, `State.actionsCapped` and `State.depthCapped` (no edges, depths or budgets). It is
R8's mitigation: a partial crawl must never pass for app structure. The one rule, defined once in
`src/measure/coverage.ts` and imported everywhere else (measure, `features.ts`, `src/read`, the
structural leaves):

| Coverage | Rule |
|---|---|
| `unexplored` | `!explored` |
| `partial` | `explored && (actionsCapped > 0 \|\| depthCapped)` |
| `complete` | `explored && actionsCapped == 0 && !depthCapped` |

A state the bounded-mode depth cap stopped (`depthCapped`) is explored with no out-edges but
blocked ones, so it is `partial`, never `complete` (planner decision B). Not explored wins over both
caps.

| Function | Result |
|---|---|
| `stateCoverage(state)` | One state's class. Reads `explored`, `actionsCapped` and `depthCapped`, nothing else (a test proves it with a Proxy). |
| `coverageCounts(states)` | `{ complete, partial, unexplored }`, summing to the number of states. `SnapshotSummary.coverage` (src/read) and `Feature.coverage` (minus `ratio`) are these counts. |
| `graphCoverage(states)` | `unexplored` when no state is explored, `complete` when every state is complete, else `partial`. An empty list (a crawl with no states, a flow that matched none) is `unexplored`, never `complete` (R8). Whole-graph, flow and app leaves carry it. Takes an array. |
| `leafCoverage(stateOrList)` | `LeafValue.coverage` for a structural leaf: `stateCoverage` for one state, `graphCoverage` for an array. |
| `completenessByFeature(features, states)` | Per feature of `features.json`, the `coverageCounts` of its states in the graph (an id the graph does not hold is not counted). |

**In scores.json.** `states[id].coverage` is `stateCoverage` of the graph state.
`app.completenessByFeature` is `completenessByFeature` over the run directory's `features.json`
(written by `ariadne features`), recomputed from the graph rather than copied. It is `{}` when
there is no `features.json`, or when the file does not describe the measured graph: a symlink,
another `featuresVersion`, another `snapshotId`, a `graphHash` that is not the sha256 of
`graph.json` (stale after a resumed crawl), or malformed feature entries. Measure never derives
features itself. In each of those cases `ariadne measure` prints one line on stderr naming the run
directory, the reason and the fix:

```
<run-dir>: app.completenessByFeature left empty (no features.json); run `ariadne features <run-dir>`, then re-measure
```

A corrupt (unparseable) `features.json` fails the measure with `invalid-config`; the message names
the file and the same fix, and nothing is written. For a crawl set every member's `features.json`
is parsed before any member is measured, so a corrupt one fails the set with no member's
`scores.json` and no `scores-set.json` rewritten.

**In scores-set.json.** `featureCompleteness[F][snapshotId]` is each member's
`app.completenessByFeature[F]`, computed while that member is measured; members that do not have F
have no entry.

## Leaf registry

`REGISTRY` in `src/measure/leaves/registry.ts` lists every leaf as a `LeafDef` (id, family, level,
unit, scopes, curve, bounds, informational, since). Implementations sit next to it and are wired up
in `src/measure/index.ts`: the per-state (fold/page) leaves in `STATE_LEAVES`, the structural
families (Levels, Connectivity; scope `whole`) in `STRUCTURAL_FAMILIES`, which measure the whole
graph at once, and the Path cost family (level `flow`, scope `whole`) in `buildFlowRecords`
(`src/measure/leaves/path-cost.ts`), one value per flow.

| Leaf | Family | Level | Unit | Scopes | Curve | Since |
|---|---|---|---|---|---|---|
| `items.controls` | items | state | count | fold, page | log-normal | 1 |
| `items.actions` | items | state | count | fold, page | log-normal | 2 |
| `items.inputs` | items | state | count | fold, page | log-normal | 2 |
| `items.links` | items | state | count | fold, page | log-normal | 2 |
| `items.navigation` | items | state | count | fold, page | log-normal | 2 |
| `items.requiredInputs` | items | state | count | fold, page | log-normal | 2 |
| `items.riskyActions` | items | state | count | fold, page | log-normal | 2 |
| `items.hiddenControls` | items | state | count | page | log-normal | 2 |
| `items.headings` | items | state | count | page | log-normal | 2 |
| `items.textLength` | items | state | chars | page | log-normal | 2 |
| `items.textDensity` | items | state | chars per 10k css px2 | page | log-normal | 2 |
| `items.openDialogs` | items | state | count | fold, page | linear-clamped | 2 |
| `items.choiceCostSec` | items | state | s | fold, page | log-normal | 2 |
| `groupings.landmarks` | groupings | state | count | fold, page | log-normal | 3 |
| `groupings.clusters` | groupings | state | count | fold, page | log-normal | 3 |
| `groupings.headingsPerSection` | groupings | state | ratio | page | log-normal | 3 |
| `groupings.listTableGroups` | groupings | state | count | fold, page | log-normal | 3 |
| `groupings.maxGroupSize` | groupings | state | count | fold, page | log-normal | 3 |
| `levels.minSteps` | levels | state | hops | whole | log-normal | 4 |
| `levels.discoveryDepth` | levels | state | hops | whole | log-normal (informational) | 4 |
| `levels.shareAtLevelK` | levels | app | ratio | whole | linear-clamped [0, 1] | 4 |
| `connectivity.outDegree` | connectivity | state | count | whole | log-normal | 4 |
| `connectivity.inDegree` | connectivity | state | count | whole | log-normal | 4 |
| `connectivity.deadEnd` | connectivity | state | boolean | whole | linear-clamped [0, 1] | 4 |
| `connectivity.betweenness` | connectivity | state | ratio | whole | linear-clamped [0, 1] | 4 |
| `connectivity.compactness` | connectivity | app | ratio | whole | linear-clamped [0, 1] | 4 |
| `connectivity.stratum` | connectivity | app | ratio | whole | linear-clamped [0, 1] | 4 |
| `path.steps` | path | flow | steps | whole | log-normal | 5 |
| `path.clicks` | path | flow | clicks | whole | log-normal | 5 |
| `path.typing` | path | flow | chars | whole | log-normal | 5 |
| `path.selects` | path | flow | selects | whole | log-normal | 5 |
| `path.scrolls` | path | flow | scrolls | whole | log-normal | 5 |
| `path.screens` | path | flow | screens | whole | log-normal | 5 |
| `path.branches` | path | flow | alternatives | whole | log-normal | 5 |
| `path.seconds` | path | flow | s-relative | whole | log-normal | 5 |
| `path.fewestHops` | path | flow | steps | whole | log-normal (informational) | 5 |

`registryVersion` is 5 (leaves-items added the twelve leaves after `items.controls` in version 2;
leaves-groupings added the five Groupings leaves in version 3; leaves-levels-connectivity added the
nine Levels and Connectivity leaves in version 4; path-selection-leaves added the nine Path cost
leaves in version 5, with `MEASURE_VERSION` unchanged). `curve` is the
registry's default for calibration; a leaf is always scored with the curve its anchor names, so a
leaf that is usually 0 (such as `items.riskyActions`) gets a `linear-clamped` anchor (see "Anchors").
The bounded ratios carry `bounds: [0, 1]`, which the linear-clamped curve clamps to.
`levels.discoveryDepth` and `path.fewestHops` are the informational leaves: shown, never averaged.

### The fold rule

Every fold-scope leaf uses `inFold()` (`src/measure/leaves/fold.ts`): a control is in the fold when
`visibility !== 'hidden' && box.y < viewport.height && box.x < viewport.width`, with the snapshot's
viewport. `Control.visibility === 'folded'` is never read: geometry decides.

### Items

Every Items leaf is a raw count or unit per state, measured by `src/measure/leaves/items.ts`. Coverage
is null on all of them (none is structural).

**In-scope controls.** `page` = the state's controls whose `visibility` is not `'hidden'`; `fold` =
those of them that pass the fold rule above. A leaf registered for `page` only has no `fold` key in
`scores.json`: headings and text have no boxes, so a fold value cannot be derived from stored facts.

**Role classes** (`roleClass()`; stored controls have no type or submit flag, so the role alone decides):

| Class | Roles |
|---|---|
| links | `link` |
| inputs | `textbox`, `searchbox`, `combobox`, `listbox`, `checkbox`, `radio`, `switch`, `slider`, `spinbutton`, `option` |
| actions | every other role (`button`, `menuitem`, `tab`, `generic`, ...) |

The classes partition the controls, so `actions + inputs + links = controls` in each scope.

| Leaf | Definition | Unit | Scopes | Inputs |
|---|---|---|---|---|
| `items.controls` | in-scope controls, risky ones included (risk is a crawl concern, not a complexity one) | count | fold, page | `Control.visibility`, `box` |
| `items.actions` | in-scope controls in the actions class | count | fold, page | `role` |
| `items.inputs` | in-scope controls in the inputs class | count | fold, page | `role` |
| `items.links` | in-scope controls in the links class | count | fold, page | `role` |
| `items.navigation` | in-scope controls inside a navigation landmark (`navLandmark !== null`), any role, so it overlaps `items.links` | count | fold, page | `navLandmark` |
| `items.requiredInputs` | in-scope inputs with `required === true` (`required` or `aria-required="true"`) | count | fold, page | `role`, `required` |
| `items.riskyActions` | in-scope controls the crawl classified as risky (`risk !== null`), any role | count | fold, page | `risk` |
| `items.hiddenControls` | controls with `visibility === 'hidden'` | count | page | `visibility` |
| `items.headings` | `State.headings.length` | count | page | `headings` |
| `items.textLength` | `State.textLength` (the body's rendered text length) | chars | page | `textLength` |
| `items.textDensity` | `textLength / (pageHeight * viewport.width / 10000)`; n/a when the page has no area | chars per 10k css px2 | page | `textLength`, `pageHeight`, snapshot viewport |
| `items.openDialogs` | `State.dialogs.length`; a dialog is in view, so fold and page are equal | count | fold, page | `dialogs` |
| `items.choiceCostSec` | `CHOICE_A + CHOICE_B * log2(n + 1)` for n >= 1, else 0; n = enabled (`disabled === false`) in-scope controls | s | fold, page | `disabled`, `visibility`, `box` |

**Missing structure facts.** `items.navigation` and `items.requiredInputs` read the facts that
collector-structure-facts added. A state measured from an older snapshot has `State.landmarks === null`
(and null `required` / `navLandmark`); on such a state both leaves are `failed` with error
`missing structure facts: re-crawl` at every scope, which nulls the Items family at read time (D2)
instead of hiding a zero. The other leaves still have values. Re-crawling fixes it.

**Known caps.** The collector keeps visible `h1`/`h2` only, at most 10, so `items.headings`
saturates at 10; raising the cap is a collector change. On mobile, a hamburger menu hides most of the
navigation at fold, so `items.navigation` at mobile fold differs in kind from desktop; curves are
keyed per viewport class, so it is never compared against a desktop anchor.

**Choice cost.** `items.choiceCostSec` is the expert (Hick-Hyman) term of Cockburn, Gutwin and
Greenberg's menu model: A. Cockburn, C. Gutwin, S. Greenberg, "A Predictive Model of Menu
Performance", Proc. CHI 2007, pp. 627-636. Its calibration ("Hick-Hyman decision parameters a_hh and
b_hh", p. 632) fits Equation 7 as `T = 0.08 log2(n) + 0.24` (R² = 0.98), so:

| Constant | Value | Paper |
|---|---|---|
| `CHOICE_A` | 0.24 s | intercept a_hh |
| `CHOICE_B` | 0.08 s/bit | slope b_hh |

Both are exported from `src/measure/leaves/items.ts`. These are the paper's values, read from the
paper; the story's fallback defaults (0.08 s + 0.15 s/bit) were not needed. The information term is
`log2(n + 1)` (the Hick-Hyman form that counts the option of choosing nothing) rather than the
paper's `log2(n)`, so one control still costs a choice. The adaptation adds
`0.08 * log2((n + 1) / n)` s to the paper's value: 0.08 s at n = 1, 0.047 s at n = 2, and under
0.01 s from n = 12 on (0.0070 s at n = 16). The model has no per-user experience input,
so only the expert term is used (no visual-search term). Path cost engine A reuses this value per
screen. Changing either constant changes extracted values and bumps `MEASURE_VERSION`.

### Groupings

Every Groupings leaf is a raw count or ratio per state, measured by `src/measure/leaves/groupings.ts`
from the structure facts (`State.landmarks`, `Control.groupId`) and the control boxes. Coverage is
null on all of them. The in-scope control sets are the Items ones (`page` = not hidden, `fold` = those
in the fold). A landmark is in the fold when its box passes the same box test
(`box.y < viewport.height && box.x < viewport.width`); hidden landmarks are never recorded.

| Leaf | Definition | Unit | Scopes | Curve | Inputs |
|---|---|---|---|---|---|
| `groupings.landmarks` | landmark regions: `State.landmarks.length`; fold counts the landmarks whose box is in the fold | count | fold, page | log-normal | `State.landmarks[].box`, snapshot viewport |
| `groupings.clusters` | geometric clusters of the in-scope control boxes (below) | count | fold, page | log-normal | `Control.visibility`, `box` |
| `groupings.headingsPerSection` | `headings.length / max(1, landmarks.length)`; a page with no landmark divides by 1 | ratio | page | log-normal | `State.headings`, `State.landmarks` |
| `groupings.listTableGroups` | distinct non-null `groupId` among the in-scope controls: the lists, tables and grids that hold a control | count | fold, page | log-normal | `Control.groupId`, `visibility`, `box` |
| `groupings.maxGroupSize` | controls in the largest geometric cluster; 0 with no in-scope control | count | fold, page | log-normal | `Control.visibility`, `box` |

`headingsPerSection` has no fold key: headings have no boxes. The registry curve is the default for
calibration only; `groupings.landmarks`, `listTableGroups` and `clusters` can be 0 on a simple page
(the dead end has no landmark, a wizard step has no list), so their anchors may need `linear-clamped`
(the test curves anchor `groupings.landmarks` that way).

**Geometric clusters.** `clusterBoxes(boxes)` is single-linkage clustering over the in-scope control
boxes (page coordinates, so fold and page use one algorithm on their own sets):

- `gap(a, b) = max(dx, dy)`, with `dx = max(0, b.x - (a.x + a.width), a.x - (b.x + b.width))` and `dy`
  likewise. Overlapping boxes have gap 0. The max (not the distance) means two boxes side by side
  link only when they are also near horizontally.
- Two boxes link when `gap <= CLUSTER_GAP_PX`, **24 CSS px**. A cluster is a connected component of
  the links (union-find, O(n²) pairs), so a chain of near boxes is one cluster.
- The result never depends on the order of the controls: the boxes are sorted by (y, x, width, height)
  before linking, and the clusters are returned in that order. Because of that sort, the scan for
  one box stops at the first later box whose top is more than the gap below its bottom (none after
  it can link), so a page of controls spread downwards costs close to linear time.
- The clustering runs once per state and viewport (`stateClusters()`), and both
  `groupings.clusters` and `groupings.maxGroupSize` read that one result.

`CLUSTER_GAP_PX` and `clusterBoxes` are exported from `src/measure/leaves/groupings.ts`. The gap is an
algorithm constant, not target config: changing it changes extracted values and bumps
`MEASURE_VERSION`. With browser default styles, 24 px links the lines of a list (a few px apart) and
two blocks 16 px apart (one block margin), but not two blocks with a heading between them, and not
two inputs separated by a label word. Clusters depend on the viewport (lines wrap differently), which is
fine because curves are keyed per viewport class.

**Missing structure facts.** `groupings.landmarks`, `groupings.headingsPerSection` and
`groupings.listTableGroups` need the facts collector-structure-facts added. A state from an older
snapshot has `State.landmarks === null`; on it the three are `failed` with error
`missing structure facts: re-crawl` at every scope, which nulls the Groupings family at read time
(D2). `groupings.clusters` and `groupings.maxGroupSize` read boxes only and keep their values. An
all-null `groupId` is **not** missing facts: a page with no list or table (a wizard step, a form)
has every `groupId` null and `listTableGroups = 0`.

**Known limits.**
- The collector skips a landmark whose own box is zero-size (for example a `nav` or `main` with
  `display: contents`), so on real sites `groupings.landmarks` can undercount and
  `headingsPerSection` can overstate. Controls inside such a landmark still count everywhere else.
- `groupId` is the innermost list, table or grid, so nested lists (a nav menu with sub-lists) count
  each sub-list that holds a control. Ids are equality tokens within one snapshot only.
- The collector keeps visible `h1`/`h2` only, at most 10, which bounds `headingsPerSection`
  at 10.

### Levels and Connectivity: the traversable graph

The structural leaves (registry 4, leaves-levels-connectivity) are measured over the whole graph,
not one state at a time. All are scope `whole` (Decision D5): a state's whole leaves join both its
fold and page subjects at read time; app leaves go in `scores.json` `app.leaves` (the App overview,
`/snapshots/<snapshot-id>/overview` in the UI, shows each one as a tile with its raw value, unit,
coverage and calibration, beside `app.completenessByFeature`; README "The UI") and in `scores.sqlite`
as `level 'app'` rows. Every value carries `LeafValue.coverage`.

**Traversable edges** (`src/measure/graph.ts`, `isTraversable()`, the only definition): `to !== null`
and `note` null, `'inferred-from-href'` or `'new-tab'`. `activated` is not required: an
inferred-from-href edge is a link to a known state the crawler did not click again, and a user can
click it (planner decision A, D7). Never traversable: blocked edges (`to: null` with a risk:
destructive, form-submit, session, download, outbound, `robots`, `excluded`), `budget:*` and
`left-app` edges. The graph has every state as a node and every traversable edge between two known
states (a multigraph, parallel edges and self-loops kept); the **simple view** drops self-loops and
merges parallel edges, and distances, betweenness, compactness and stratum read it. The **start
state** is the first state with `parent === null` and `depth === 0`.

**Coverage.** `connectivity.outDegree` and `connectivity.deadEnd` carry the state's own coverage
(`stateCoverage`). `levels.minSteps`, `levels.discoveryDepth`, `connectivity.inDegree`,
`connectivity.betweenness` and every app leaf carry `graphCoverage(all states)`: they depend on the
whole graph, so they are only as complete as the crawl. A value on a `partial` graph is flagged, not
hidden; a dead end is never counted on a state that is not complete.

**Cost** on V states and E traversable edges: degrees, dead ends, minSteps O(V + E); betweenness
(Brandes) O(V E); compactness and stratum one BFS per state, O(V (V + E)) time and O(V) memory. A
flayr-sized member (about 120 states and 1,100 edges) is about 130k steps for each: milliseconds.
There is no runtime graph library: the algorithms are a few lines each, and `graph.ts` stays pure,
so it is safe to reach from `src/read`. graphology 0.26.0 and graphology-metrics 2.4.2 (MIT, pinned
dev dependencies) are the test oracle for betweenness only.

### Levels

| Leaf | Level | Definition | Unit | Coverage |
|---|---|---|---|---|
| `levels.minSteps` | state | fewest traversable steps from the start state (BFS on the simple view); `n/a` when no traversable path reaches the state, or there is no start state | hops | graph |
| `levels.discoveryDepth` | state | `State.depth`, the discovery depth (BFS at first discovery, under budget caps); informational, never averaged | hops | graph |
| `levels.shareAtLevelK` | app | (reachable states with `minSteps >= levelsK`) / (reachable states), in [0, 1]; the start counts as reachable at 0; `n/a` with no start state. `levelsK` is `ResolvedMeasureConfig.levelsK` (3 by default) | ratio | graph |

**Depth vs Levels.** `discoveryDepth` can exceed `minSteps`: a state first found three steps down
may later turn out to be linked from the start. Levels (`minSteps`) is the scored value.

### Connectivity

| Leaf | Level | Definition | Unit | Coverage |
|---|---|---|---|---|
| `connectivity.outDegree` | state | distinct states this state links to over traversable edges (performed and inferred-from-href alike; parallel edges once; a self-loop counts the state itself once); `n/a` on an unexplored state | count | state |
| `connectivity.inDegree` | state | distinct states that link to this state over traversable edges (same rules) | count | graph |
| `connectivity.deadEnd` | state | 1 or 0 on a **complete** state (below); `n/a` on a partial or unexplored state | boolean | state |
| `connectivity.betweenness` | state | normalized betweenness on the simple view (below) | ratio | graph |
| `connectivity.compactness` | app | Botafogo compactness Cp (below); `n/a` with one state or none | ratio | graph |
| `connectivity.stratum` | app | Botafogo stratum St (below); `n/a` with one state or none | ratio | graph |

**Dead end** (`deadEnd()` in `src/measure/leaves/connectivity.ts`). On a complete state: 0 when it has
a traversable exit to another state (a performed or an inferred-from-href link); else 0 when it has an
explained exit (`isExplainedExit()`): a `robots` or `excluded` blocked edge, or a `to: null`
`budget:*` edge (`budget:max-states`, `budget:per-route`). These are exits the crawl chose not to
follow; a budget edge even reached a new state, which only the budget kept out of the graph, so a
budget-exhausted crawl shows no false dead ends. Else 1. Explained exits are not traversable: they
never count toward `outDegree` or the distances. Risky blocked edges (e.g. the wizard's Publish) and
`left-app` edges neither count as exits nor explain a dead end. A partial state (actions-capped or depth-capped: a
depth-capped state has only blocked edges) and an unexplored state are `n/a` with their coverage, never
1, so a partial crawl never passes for structure (R8, grill H1). The fixture's `/v2/legacy`, whose only
link goes to the excluded `/v2/admin/old`, has deadEnd 0 and outDegree 0; `/v2/dead-end` has 1.

**Suspected reach failure (t-034).** The crawler marks a state `explored: true` with no edges when
`reach()` fails, so it would look like a complete dead end. Until t-034 lands, when the snapshot's
`stats.unreachableStates > 0`, an explored state with no recorded edge of any kind has
`connectivity.deadEnd` and `connectivity.outDegree` `n/a` with `error` set to
`no edge recorded and the crawl logged unreachable states: reach() may have failed (t-034)`.

**Edges not recorded (PANT-4394).** With no unreachable state logged, an explored state that was not
depth-capped (a depth-capped state was never expanded, so it has no edges by design), has no recorded
edge of any kind and still links to another page of the app (a visible, enabled, unblocked control whose
`href` has the same origin and another path or query, or another hash route `#/...` / `#!...`) lost its
edges too: those links lead somewhere. Its `connectivity.deadEnd` and `connectivity.outDegree` are `n/a`
with `error` set to
`no edge recorded although the state links to other pages: its edges were not recorded (PANT-4394)`.
Only an explored state with no edge and no such link is a real dead end. The rule is
`edgesNotRecorded()` in `src/measure/leaves/connectivity.ts`; the digest (`ariadne digest`) and the UI
graph view ask the same function.

**Betweenness.** Brandes' algorithm, unweighted and directed, over every ordered pair (s, t) with
s ≠ v ≠ t, normalized by 1 / ((n − 1)(n − 2)) when n > 2: exactly graphology-metrics
`betweennessCentrality(simpleGraph, { normalized: true })`, which the test checks on hand graphs and a
fixture crawl.

**Compactness and stratum.** R. A. Botafogo, E. Rivlin, B. Shneiderman, "Structural Analysis of
Hypertexts: Identifying Hierarchies and Useful Metrics", ACM TOIS 10(2), 1992, pp. 142-180. With
n states and the distance matrix M of the simple view (M[i][j] = fewest steps from i to j, ∞ when
j is unreachable from i):

- Converted distance (p. 145): C[i][j] = M[i][j] when finite, else K. K = n, the paper's choice
  (p. 149): it exceeds every finite distance (at most n − 1).
- Compactness (pp. 160-161): Cp = (Max − Σ_{i≠j} C[i][j]) / (Max − Min), with Max = (n² − n)·K and
  Min = n² − n (the diagonal is always 0). Cp is 1 when every state links to every other and 0 when
  no state reaches another (Fig. 15a/b, p. 162). Higher means more cross-linked.
- Stratum (pp. 165-167): on M, not the converted matrix (p. 165: infinite entries are left out of
  the sums). status(i) = Σ_j of the finite M[i][j]; contrastatus(j) = Σ_i of the finite M[i][j];
  prestige(i) = status(i) − contrastatus(i); absolute prestige = Σ |prestige|; LAP = n³/4 for even n,
  (n³ − n)/4 for odd n (p. 167); St = absolute prestige / LAP. St is 1 on a linear chain and 0 on a
  cycle or a complete graph.

Checked in `test/leaves-structure.test.ts` against the paper's own examples: Fig. 15c (5 nodes,
CD = 60, Cp = 0.5; stratum 0.6 by hand: prestige 6, 2, −4, 1, −5, absolute 18, LAP 30), Fig. 17
(prestige 8, 6, 1, −2, −4, −9) and Fig. 18 (the 4-node chain, absolute prestige 16 = LAP; the
4-node cycle, 0). The formulas are the paper's; nothing in the story's design decision differed.

### Path cost

Nine leaves per flow (level `flow`, scope `whole`), in `FlowRecord.leaves`. All but `path.seconds`
are counts read off the resolved `FlowPath`, the same for every engine. A step is one entry of
`path.steps`: a click, a typed value, a select, or a navigation.

| Leaf | Unit | Rule |
|---|---|---|
| `path.steps` | steps | the number of steps, a blocked last step included |
| `path.clicks` | clicks | steps whose action type is `click`. A step over an `inferred-from-href` edge is one step and one click, and so is a blocked press |
| `path.typing` | chars | characters typed: the sum of the length of `action.value` over the `type` steps (a null value counts 0) |
| `path.selects` | selects | steps whose action type is `select` |
| `path.scrolls` | scrolls | steps where engine A emits a `SCROLL`: the step has a stored control, is not a navigation, the control is outside the fold ([the fold rule](#the-fold-rule)) and its box starts at or below one viewport height. A hidden control that starts inside the first viewport counts 0, as in the engine |
| `path.screens` | screens | distinct state ids among every step's `from` and non-null `to` |
| `path.branches` | alternatives | the sum over steps of max(out-degree of the step's `from` state − 1, 0): the other ways out the person passed over. The out-degree is `connectivity.outDegree`'s count, distinct neighbour states over traversable edges, so `inferred-from-href` exits count and blocked, `budget:*` and `left-app` exits do not. A state visited by two steps counts twice |
| `path.seconds` | s-relative | `timings.A.seconds`: engine A's relative prediction with the preset in force. Never measured time |
| `path.fewestHops` | steps | `FlowRecord.fewestHops`: the fewest traversable steps between the same ends. Informational. For an auto flow it equals the target state's `levels.minSteps` |

A flow of no steps (its start is its goal) has 0 for every count and 0 seconds. For a joined flow the
counts run over all segments, `path.branches` reads each step's out-degree in the graph its segment
was resolved in, and `path.scrolls` uses the measured member's viewport, as engine A does.

**Choice time.** Engine A adds a choice time per step from `KlmContext.choiceSec(stateId)`. Measure
answers with the `from` state's `items.choiceCostSec` page value from the `states` block being
written, or null when that leaf is not `ok` (the engine then notes `choice n/a`). That is segment 0.
A step of a joined flow's later segment takes its `from` state's value from that segment's own graph,
computed by the same leaf, even when the member's graph has a state with the same id: each state id
answers from the segment whose steps leave it.

**Engines.** `ENGINES` in `src/measure/leaves/path-cost.ts` lists the engines that time each flow, and
`timings` is keyed by engine id. A new engine is added there and nowhere else. Measure runs engines
synchronously (`FlowEngine.time()` returns the `PathTiming`), through `timeKlm()` for engine A.
**This deviates from C5**, whose `PathCostEngine.time()` returns a promise: measure writes
`scores.json` synchronously and cannot await. `timeKlm()` and `createKlmEngine().time()` both call the
one `timePath` in `src/measure/engines/klm.ts`, so the two cannot give different numbers. An engine
that has to be awaited (engine B may) needs `measureRun` and `measureSet` to become async first.

**Size.** Each step stored in `scores.json` holds a full copy of its control, and each timing holds
its operator list. Flow resolution caps the auto-flow paths of one snapshot at 200,000 steps
(`MAX_AUTO_FLOW_STEPS`). All auto flows share one Dijkstra search and one breadth-first search.

## scores.sqlite

Built fresh under a temp name in the run directory, then moved into place (D2), so a reader never
sees a half-built file. The move is not an atomic replace: the old `scores.sqlite` is deleted first and
the temp file is then renamed to the free name, so for a moment there is no `scores.sqlite`, and a
crash in that window leaves none (the next measure rebuilds it). The reason is btrfs: a rename that
replaces a non-empty file starts writeback of the new file inside `rename()`, which took 8 to 15 s for
a 118 MB mirror under heavy disk load, with no way for a measure job to heartbeat (t-041); a rename to
a free name does not. `scores.sqlite` has no reader in Epic 1. `scores.json`, which the UI reads,
keeps its atomic replace. The temp
file is built with `synchronous = OFF`, so SQLite never calls fsync on it: nobody reads it before the
rename, a failed build is deleted, and its durability is that of `scores.json` (also written without
fsync). This keeps a measure job's heartbeat from waiting on fsync (t-041). The rollback journal stays
(node:sqlite's defensive mode keeps `journal_mode` from being turned off); without fsync it costs next
to nothing. It has no
other consumer in Epic 1. Only `src/measure/index.ts` imports `node:sqlite`; nothing under
`src/read` reaches it.

| Table | Columns | Rows |
|---|---|---|
| `leaf_values` | `snapshot_id, level, subject_id, leaf_id, scope, value, status, coverage, error` | one per (subject, leaf, scope): `level` `'state'` with the state id, `'flow'` with the flow id (scope `whole`), `'app'` with the snapshot id (scope `whole`) |
| (none) | | `flowsError` and `timingErrors` are the two fields of `scores.json` with no mirror here. `timingErrors` names the engines missing from a flow's `timings_json` and why. For `flowsError`: when it is set, the `flows` table is empty and there is no `'flow'` row. Read `scores.json` to tell "not measured" from "no flows" |
| `flows` | `snapshot_id, flow_id, name, kind, status, fewest_hops, path_json, timings_json` | one per `FlowRecord`: `path_json` is the `FlowPath` as JSON (NULL when not found), `timings_json` the `timings` object. The flow's `path.*` leaves are `leaf_values` rows of level `'flow'` |

## Scoring curves

A curve turns a raw leaf value into a **leaf score** in [0, 1], where higher means more complex.
Scores are computed at read time from `scores.json` and a selected curves version (C3); nothing in
`scores.json` changes when the curves do. The curves are in `src/measure/curves.ts` and the store
in `src/measure/curves-store.ts`. Neither module reaches `node:sqlite`, because `src/read` will import
them. Decision: D7.

### Anchors

A curves file holds one **anchor** per `AnchorKey` = `` `${QualifiedLeafId}|${ViewportClass}|${LeafScope}` ``,
e.g. `items.controls@state|desktop|fold`. An anchor gives two values in the leaf's own unit:

- `simple`: the value that scores **0.1**;
- `typical`: the value that scores **0.5**.

It also records where they came from (`sources`, `n`, `statistic`, `flags`). A leaf with no anchor
in the selected version is uncalibrated: the read-time tree excludes it from its family (Decision 2).

| Curve | Formula | Anchor rule | Use |
|---|---|---|---|
| `log-normal` | `1 - getLogNormalScore({ median: typical, p10: simple }, value)` | `0 < simple < typical` | counts and other unbounded leaves |
| `linear-clamped` | `x = bounds ? clamp(value, bounds) : value`; `clamp(0.1 + 0.4 * (x - simple) / (typical - simple), 0, 1)` | `simple !== typical` | bounded ratios (`LeafDef.bounds`), and leaves where fewer is more complex (`simple > typical`) |

`getLogNormalScore` is Lighthouse's (v13.6.0 `shared/statistics.js`, Apache-2.0), ported unchanged
apart from TypeScript types and with its licence header kept. Lighthouse maps `p10` to 0.9 and the
median to 0.5, so the inversion maps `simple` to 0.1 and `typical` to 0.5, and keeps Lighthouse's
clamping bands: at or below `simple` the score is at most 0.1, up to `typical` it is in [0.1, 0.5],
and above `typical` it is over 0.5. A value of 0 or less scores 0. A leaf whose `simple` value
would be 0 (for example `items.riskyActions`, where most screens have none) cannot use
`log-normal` and needs a `linear-clamped` anchor.

### Curves files

```ts
interface CurvesFile {                     // immutable once written; name is the identity
  name: string;                            // 'scoring-curves@N', optionally '-suffix': scoring-curves@0-test
  version: number; basedOn: string | null; // version = N
  treeVersion: 'basic-average@1';
  createdAt: string; createdBy: 'ariadne curves derive' | 'test';
  derivation: { from: string[]; rule: string; fixtureExcluded: boolean } | null;
  anchors: Partial<Record<AnchorKey, Anchor>>;
  contentHash: string;                     // sha256 hex of the canonical JSON without contentHash
}
```

A file is stored as `${name}.json`. `contentHash` is `contentHashOf(file)`: the sha256 of the file
without `contentHash`, serialised with keys sorted recursively and no whitespace. Reading a file
validates it and throws, naming the file and the field, `AnchorKey` or hash at fault, when:

- its name does not match `^scoring-curves@\d+(-[a-z0-9]+)?$`, its file name is not `${name}.json`, or `version` is not N;
- an anchor key is not an `AnchorKey`, or an anchor breaks its curve's rule (above);
- `contentHash` is not the canonical hash (the file was edited after it was written).

### The store and the `current` pointer

```text
ARIADNE_HOME/curves/          searched first; Epic 2's derive and accept write here
  scoring-curves@N.json
  current.json                { "current": name | null, "history": [{ name, acceptedAt, acceptedBy }] }
<repo>/curves/                searched second; read-only; Epic 2's `ariadne curves export` commits here;
                              located by ARIADNE_CURVES_REPO (absolute path), read at run time
```

`current.json` is read only from `ARIADNE_HOME/curves/`, and a missing file means
`{ current: null, history: [] }`. A name found in both sources must have the same `contentHash`.
Otherwise every read of it (`listCurves`, `loadCurves`, `resolve`) throws a duplicate-name error.
With the same hash, the name is listed once. Nothing in Ariadne writes the repo's `curves/`.

The repo source is a root the caller supplies, never a path derived from the code's location (the
UI bundles this code into its standalone build). `defaultCurvesDirs()` and `createReadApi()` with no
arguments read `ARIADNE_CURVES_REPO` at call time: an absolute path to an existing directory, else no
repo source. `ariadne ui` sets it to `<repo>/curves` for the UI server unless an absolute path is
already set.

**Errors.** A file that fails validation throws `CurvesFileError` (`code: 'corrupt-curves'`); one
name in both sources with different content throws `DuplicateCurvesError`
(`code: 'duplicate-curves'`). Their `message` names files by base name and sources by role, with no
directory, so a UI may show it; the full paths are in `path` (CurvesFileError) and `paths`
(DuplicateCurvesError), for logs.

| Function | Returns |
|---|---|
| `listCurves()` | `{ name, current }[]` for every version in both sources, each validated, in version order. Fail-closed: one corrupt or duplicate file makes the whole call throw |
| `loadCurves(name)` | the validated `CurvesFile`; throws `NotFoundError` for a malformed or unknown name |
| `readCurrent()` | the `CurrentPointer` |
| `resolve(selection)` | `'none'` → null; `'current'` → the pointed-to file, or null while the pointer is null; a name → that file |
| `setCurrent(name, by)` | test-only: moves the pointer and appends a history entry (Epic 2's `curves accept` replaces it) |

**`listCurves` is fail-closed in Epic 1.** It validates every file it lists, so a single corrupt
file or duplicate name makes it throw, and nothing is listed. That is acceptable while the only
version is the test fixture. Epic 2's curves picker should change it to return
`{ name, current, error? }` per file, so one bad file is shown as broken and the rest stay
selectable. `loadCurves` and `resolve` keep throwing for the bad file itself.

**Selection values** (`CurvesSelection`): `'current'`, `'none'`, or a version name. Epic 1 ships no
production curves, so outside tests the pointer stays null, `'current'` resolves to no curves, and
every leaf is uncalibrated.

**The test curves file.** `test/fixtures/curves/scoring-curves@0-test.json` (`createdBy: 'test'`) is
used only by tests and the UI e2e, and is never a production curve. It anchors 21 keys, the same
7 for each of desktop, tablet and mobile:

| Leaf @ scope | Curve | simple | typical |
|---|---|---|---|
| `items.controls@state` fold | log-normal | 8 | 25 |
| `items.controls@state` page | log-normal | 15 | 60 |
| `items.actions@state` fold | log-normal | 3 | 10 |
| `items.actions@state` page | log-normal | 6 | 25 |
| `groupings.landmarks@state` fold and page | linear-clamped | 2 | 6 |
| `connectivity.outDegree@state` whole | log-normal | 3 | 10 |

Every other leaf, `items.inputs` included, is deliberately left unanchored, so the tests can show
that an uncalibrated leaf is excluded from its family.

## Metric tree

The tree turns raw leaf values plus a selected curves version into leaf, family and complexity
scores, at read time. Nothing is written: `scores.json` stays raw, and a curves switch re-grades
with no re-measure. Code: `src/measure/tree.ts` (pure: no I/O, no clock) and `loadScores` in
`src/read/scores.ts`. Decision: D7 part 2.

```ts
scoreSubject(input: ScoredInput, curves: CurvesFile | null, registry = REGISTRY): ScoredSubject
scoreSnapshot(raw: ScoresFile, curves: CurvesFile | null, sel: CurvesSelection, registry = REGISTRY): ScoredSnapshot
familiesCounted(subject): { k, n }        // "k of n families"
createReadApi().loadScores(id, { curves?: 'current' | 'none' | name }): ScoredSnapshot & { stale: StaleReason | null }
createReadApi().listCurves(); createReadApi().loadCurves(name)
```

In the UI, State detail's **Metric tree panel** (`ui/app/components/MetricTree.tsx`, ui-metric-tree-panel)
draws one state's `ScoredSubject` at the selected scope and curves: complexity -> families -> leaves,
with each leaf's raw value, unit, scope tag, coverage, anchor and score, in the labels of the roll-up
rules below. It renders what `loadScores`, `familiesCounted` and `leavesCounted` return and computes
nothing. It does not drill below a leaf to the controls behind it: `scores.json` stores no per-leaf
member lists (C2).

### Subjects and scope joining

| Subject | Level | Scope | Leaves |
|---|---|---|---|
| state × fold | `state` | `fold` | the state's `fold` leaves and its `whole` leaves |
| state × page | `state` | `page` | the state's `page` leaves and its `whole` leaves |
| flow | `flow` | `whole` | the flow's `path.*` leaves |
| app | `app` | `whole` | the app leaves |

A leaf's anchor is looked up at `` `${leafId}@${level}|${viewportClass}|${leaf.scope}` ``, so a
`whole` leaf uses scope `whole` in both the fold and the page subject.

### Roll-up rules (Decision 2)

| Leaf | `calibration` | `score` |
|---|---|---|
| status `n/a` | `n/a` | null |
| an anchor exists in the selected curves | `calibrated` | the curve value when status `ok`; null when `failed` |
| no anchor (or no curves) | `uncalibrated` | null |

- **Family** score: the unweighted mean of its applicable (not `n/a`), non-informational, calibrated
  leaves, labelled `basic-average`. An uncalibrated applicable leaf is listed in `excludedLeaves`
  and does not null the family.
- **Family reason**, first that applies:

  | Reason | When |
  |---|---|
  | `failed-leaf` | any non-informational leaf failed, anchored or not |
  | `no-applicable-leaves` | every non-informational leaf is `n/a` (or there is none) |
  | `uncalibrated` | no applicable leaf is calibrated |
  | null | the family has a score |

- **Informational** leaves (`LeafDef.informational`, e.g. `levels.discoveryDepth`) are listed with
  their raw value and never enter a mean, and a failed one does not null its family.
- **Complexity**: the unweighted mean of the families that score (`included`, in family order:
  items, groupings, levels, connectivity, path, accessibility, consistency, visual); the rest are
  in `excluded` with their reason. Shown as "k of n families", where n counts the families with a
  leaf in that subject. Null when no family scores.

### Selection values and loadScores

| Selection | Curves |
|---|---|
| `'current'` (default) | the file `current.json` points to; none while the pointer is null or absent |
| `'none'` | none: every leaf uncalibrated, every family and complexity null |
| `'scoring-curves@N[-suffix]'` | that version; not-found (naming it) when it does not exist |

`loadScores` returns the scored snapshot with `curves` (the version name or null), `selection`,
`raw` (scores.json as parsed) and `stale` (the C2 staleness against graph.json, recomputed on every
call; no graph.json reads as `graph-changed`). It throws `NotFoundError` for a malformed or unknown
snapshot id or curves name, a snapshot with no `scores.json`, or a file or directory that resolves
outside its root (runs root, `ARIADNE_HOME/curves`, the repo `curves/`), and
`UnsupportedScoresError` for another `scoresVersion`.

The scored result is cached in-process (LRU, 32 entries) by
`sha256(scores.json bytes)|curves name|contentHash`. Cached results are shared, so they are
deep-frozen; `selection` and `stale` are set per call. The parsed `scores.json` is cached the same
way, by the sha256 of its bytes, and shared with `leafQuantiles`, so switching curves or opening the
States table re-reads and hashes the file but does not parse it again.

### Reading the States table (relative vs score)

The States table (`/snapshots/<id>/states`, ui-states-table) shows raw leaf values; colour means one
of two different things, and the two are never mixed up:

- **relative** (blue square chips, tag `Q1`..`Q5`). `leafQuantiles(setId, { viewportClass, scope })`
  (src/read/scores.ts) gives each ok raw value of a state-level leaf its mid-rank quantile among the
  set's members of that viewport class at that scope: q = (count below + 0.5 × count equal) / n, where
  n counts only the ok values of that leaf (n/a, failed and absent values get none). A leaf with only a
  `whole` value counts under both scopes. The table cuts q into fifths (Q1 = 0–0.2 … Q5 = 0.8–1). It is
  a rank inside this crawl set, so it changes when the set changes and says nothing about how complex a
  state is. Values 4, 9 and 9 give 1/6, 2/3 and 2/3 (Q1, Q4, Q4).
- **score** (orange round pills with a 0–1 number). Only for a leaf the selected curves version
  calibrates for this class and scope, and for family and complexity cells that have a score (the basic
  average, with "k of n"). Selecting a version re-grades at read time; `scores.json` is not rewritten.

Results are cached by content (the sha256 of every member's `scores.json`, the class and the scope).

## Features

A **feature** is a navigable area of the app: a top-level navigation entry (a control inside a
`navigation` landmark), its route-prefix subtree, and any dialog or wizard reached from it (contract
C7, `src/measure/features.ts`). Features are derived after the crawl from the finished `graph.json`
and written next to it as `features.json` (shape: [graph-schema.md](graph-schema.md#sibling-artifacts)).
Epic 2 ratings key on feature ids, so the ids are stable across crawls of an unchanged app.

```sh
scripts/env.sh npx tsx src/cli.ts features runs/<snapshot-id>          # (re)derive features.json
scripts/env.sh npx tsx src/cli.ts features <set-id> --json             # every finished member of a crawl set
```

`features` never takes the crawl lock, so it runs alongside a crawl. A directory argument is a run
directory; anything else is a crawl set id, looked up as `runs/sets/<set-id>/set.json` under the runs
root, and each member's run directory is `<runs root>/<snapshotId>` (the manifest's `runDir` string
is not trusted). A member whose `snapshotId` is null, is not a snapshot id (`../x`, `/abs`), or
resolves outside the runs root (a symlinked directory) is skipped, and nothing outside the runs root
is read or written; so is a member with no `graph.json` yet. Each skipped member is listed with why. `--json` prints
`{ "ok": true, "data": { "features": N } }` for a run directory (a set adds `members`), or
`{ "ok": false, "error": { "code", "message" } }`: `not-found` (no `graph.json`, or neither a run
directory nor a set), `invalid-config` (bad arguments, exit 2), `internal` (anything else). Every
crawl session also writes `features.json` when it ends (crawl-mode-flows), with `Feature.flows` from
its walkthroughs; this command derives it again (and fills `Feature.flows` from `walkthroughs.json`
when the run has one).

### The id rule

```ts
featureIdFor(routePrefix, navLabel) = `${routePrefix}|${navLabel === null ? '' : normalizeName(navLabel)}`
// featureIdFor('/pricing', 'Pricing & Plans 2026') === '/pricing|pricing & plans #'
// featureIdFor('/pricing', null)                    === '/pricing|'
```

`featureIdFor` is the one id function. The live route-prefix approximation a flows-mode crawl uses
(R13) calls the same function and the same `routePrefixOf`. `normalizeName` (src/signature.ts) folds
counters, so `Inbox (3)` and `Inbox (4)` give one id. Nothing unstable (state ids, sequence numbers,
timestamps, the origin or port) is part of an id. An id changes when a nav label's wording changes:
that is expected (ratings have a route + title fallback).

**Route prefixes are relative to the start URL (PLANNER DECISIONS 2026-11-21 and 2026-11-22,
feature-inventory review).** The base (`routeBaseOf`) is the start URL's normalized path with a
trailing `/`, except when its last segment looks like a file (contains a `.`): then it is that
segment's parent directory. Query and hash are ignored. So `/v2` gives `/v2/`, `/v2/` gives `/v2/`,
`/app/index.html` gives `/app/`, and `/` gives `/`. `routePrefixOf(route, base)` is the base plus the first path segment of the
route below it, with query and hash dropped; a route equal to the base gives the base (`/v2`, or `/`);
a route outside the base gives `/` plus its first segment. For a root start URL this is the plain
`/` + first-segment rule. Example: a crawl started at `/v2/` gets `/v2/campaigns`, `/v2/audience`,
`/v2/settings` and `/v2/help`, where the old rule would have folded them all into `/v2`.

### Nav entries

Nav entries come from states with `depth <= 1` (so a mobile menu-open state counts). A control is an
entry when it is in a navigation landmark (`navLandmark !== null`), not hidden and not risky, and:

- it is a same-origin link: its prefix is `routePrefixOf(normalizeRoute(href), base)`; or
- it has no href and an activated edge from that state leads to a state on another route: its prefix
  is that state's route prefix. A control whose edge stays on the same route is a toggle (a menu
  button), not an entry.

There is one feature per route prefix. The first entry by (state discovery order, `navLandmark`
index, control order) supplies `navLabel` (its trimmed accessible name, null when empty) and `name`
(the label, else the prefix). Nested nav links (sub-items) fold into their parent's prefix. Features
are listed in that first-entry order. When a site marks no navigation landmark (or the collector
skips it, e.g. a zero-size `display: contents` nav), there are no entries and every state is
unassigned.

### Assignment

Every state is in exactly one feature or in `unassigned`:

1. the feature whose `routePrefix` equals `routePrefixOf(state.route, base)`: the one prefix rule,
   shared with the live approximation (R13). A prefix outside the base (e.g. `/a`, from a nav link
   to `/a/c` when the base is `/a/b/`) therefore never takes pages inside the base, and the base
   route (with any query) belongs only to a feature whose prefix is the base itself;
2. else the feature of its nearest ancestor (following `State.parent`) assigned by rule 1, so a
   dialog or wizard belongs to the feature it was reached from;
3. else `unassigned`.

(PLANNER DECISION 2026-11-22, feature-inventory review; it replaced a longest-covering-prefix rule.)

Within a feature, states keep graph order.

### Coverage

Each state is classed by the one coverage rule (`stateCoverage` / `coverageCounts`, src/measure/coverage.ts):
`unexplored` = `!explored`; `partial` = `explored && (actionsCapped > 0 || depthCapped)`;
`complete` = `explored && actionsCapped == 0 && !depthCapped`. A depth-capped state is partial.
`Feature.coverage` is the counts plus `ratio = complete / states.length` (0 when the feature has no
states). `deriveFeatures` calls `coverageCounts`, so measure's `app.completenessByFeature` gives the same counts.

`Feature.flows` lists the flow ids of walkthroughs whose `featureId` is the feature's id (from
`walkthroughs.json`, C7, when the run has one), else `[]`.

The read library reads the file back with `loadFeatures(id)` (src/read/artifacts.ts): `null` when
the snapshot has no `features.json` yet, the parsed `FeaturesFile` when it has one,
`UnsupportedFeaturesError` for another `featuresVersion`, and `NotFoundError` for a malformed or
unknown snapshot id or a directory or file that is a symlink or resolves outside the runs root.
