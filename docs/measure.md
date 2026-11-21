# Measure

Measure is the second stage. It reads a v2 snapshot (`graph.json`), measures every registered
**leaf** on every state, and writes the raw values next to the snapshot:

- `scores.json`: the member scores file (contract C2). It is canonical.
- `scores.sqlite`: a queryable mirror of it.

```sh
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id>           # re-measure, then print the ranking
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id> --show    # print the ranking from scores.json
scripts/env.sh npx tsx src/cli.ts measure runs/<snapshot-id> --json    # CliEnvelope on stdout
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
| `invalid-config` | bad arguments (exit 2) |
| `internal` | anything else, e.g. a corrupt file |

Measure never takes the crawl lock (D4 amended: only crawls lock), so it can run while a crawl is
running. It measures a finished `graph.json` only.

## scores.json (member file)

Raw values only. There is no curves name, no leaf score, no family score and no complexity value:
scores are applied at read time (C3), so a new curves version re-grades without a re-measure and
never makes this file stale.

```ts
interface ScoresFile {
  scoresVersion: 1; snapshotId: string; crawlSet: string | null; viewportClass: ViewportClass;
  graphHash: string;                       // sha256 of the graph.json bytes
  measureConfigHash: string; measureConfig: ResolvedMeasureConfig;
  measureVersion: string;                  // leaf-extraction code version, e.g. 'measure@1'
  registryVersion: number;                 // leaf registry version at measure time
  measuredAt: string;                      // ISO 8601
  states: Record<string, {                 // key: state id (signature)
    route: string; title: string; coverage: Coverage;
    leaves: Record<LeafId, Partial<Record<LeafScope, LeafValue>>>;
  }>;
  flows: Record<FlowId, FlowRecord>;       // {} until flows are measured
  app: { leaves: Record<LeafId, LeafValue>; completenessByFeature: Record<FeatureId, CoverageCounts> };
}
interface LeafValue { value: number | null; status: 'ok' | 'n/a' | 'failed'; coverage: Coverage | null; error: string | null }
```

The types are in `src/measure/scores.ts`, verbatim from C2. `value` is in the leaf's unit and is
null unless `status` is `'ok'`. `coverage` is set only by structural leaves. A leaf that throws on a
state gets `{ value: null, status: 'failed', error: <message> }` for each of its scopes on that
state; the other leaves and the rest of the run go on.

**State coverage** uses the one coverage rule: `unexplored` = not explored; `partial` = explored and
(`actionsCapped > 0` or `depthCapped`); `complete` = explored with neither. It is
`stateCoverage()` in `src/measure/scores.ts`, which `src/read` also uses for `SnapshotSummary.coverage`.

**Measure config.** Until the measure config file exists (statematcher-flow-config), the resolved
config is pinned: `{ measureConfigVersion: 1, target, sourcePath: null, flows: [], presets: {},
presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' }, levelsK: 3 }`.
`measureConfigHash` is the sha256 of its canonical JSON (sorted keys) without `sourcePath`, so moving
the file never changes the hash.

## Staleness

Checked at read time (`staleness()` in `src/measure/scores.ts`, `scoresStalenessAtPath(runDir)` in
`src/read/scores.ts`). The first reason that applies wins:

| Reason | Test | Meaning |
|---|---|---|
| `graph-changed` | sha256 of the current `graph.json` bytes differs from `graphHash` (e.g. after `crawl --resume`) | re-measure required |
| `measure-config-changed` | the current measure config hash differs from `measureConfigHash` | re-measure required |
| `measure-version-changed` | `MEASURE_VERSION` differs from `measureVersion` | re-measure required |
| `leaves-added` | `registryVersion` is older than the registry's | still valid; newer leaves are absent |

`--show` refuses the first three (`stale-graph`, no ranking) and prints the ranking with a warning on
stderr for `leaves-added`. Re-running `measure <run-dir>` clears every reason.

**`measureVersion` vs `registryVersion`.** `MEASURE_VERSION` (`src/measure/scores.ts`) changes only
when the code that extracts an existing leaf changes, because old values may then be wrong. Adding a
leaf bumps `registryVersion` (`src/measure/leaves/registry.ts`) instead: older files keep their
values, show `leaves-added`, and the new leaf reads as "not measured" until a re-measure.

## Leaf registry

`REGISTRY` in `src/measure/leaves/registry.ts` lists every leaf as a `LeafDef` (id, family, level,
unit, scopes, curve, informational, since). Implementations sit next to it and are wired up in
`STATE_LEAVES` (`src/measure/index.ts`).

| Leaf | Family | Level | Unit | Scopes | Curve | Since |
|---|---|---|---|---|---|---|
| `items.controls` | items | state | count | fold, page | log-normal | 1 |

### The fold rule

Every fold-scope leaf uses `inFold()` (`src/measure/leaves/fold.ts`): a control is in the fold when
`visibility !== 'hidden' && box.y < viewport.height && box.x < viewport.width`, with the snapshot's
viewport. `Control.visibility === 'folded'` is never read: geometry decides.

### items.controls

The interactive controls on the state. `page` counts every control whose visibility is not
`'hidden'`, risky ones included (risk is a crawl concern, not a complexity one); `fold` counts those
of them in the fold. Coverage is null (it is not a structural leaf).

## scores.sqlite

Built fresh under a temp name in the run directory and renamed over the old file (D2). It has no
other consumer in Epic 1. Only `src/measure/index.ts` imports `node:sqlite`; nothing under
`src/read` reaches it.

| Table | Columns | Rows |
|---|---|---|
| `leaf_values` | `snapshot_id, level, subject_id, leaf_id, scope, value, status, coverage, error` | one per (subject, leaf, scope): `level` `'state'` with the state id, `'flow'` with the flow id (scope `whole`), `'app'` with the snapshot id (scope `whole`) |
| `flows` | `snapshot_id, flow_id, name, kind, status, fewest_hops, path_json, timings_json` | one per flow; empty until flows are measured |
