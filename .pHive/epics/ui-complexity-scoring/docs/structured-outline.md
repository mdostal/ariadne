# Structured Outline: ui-complexity-scoring (Epic 1)

**Epic:** `ui-complexity-scoring` · **Branch:** `feat/ui-complexity-scoring` (from `main`) · **Size:** Large
**Scope:** vertical-plan steps 1a, 1b, 1c, G1, 1d, 2a, 2b, 2c, 3a, 3b, 4a, 4b, plus stretch S1 (Cogulator engine B) and S3 (app graph view).
**Sibling epic:** `ariadne-calibration` (steps 5a, 5b, G2, 6a–6c, G3, 7, stretch S2a/S2b; stub at `.pHive/epics/ariadne-calibration/epic.yaml`). Part 9 covers the boundary.
**Inputs:** design-discussion.md rev 4 with §3b and the H/V-gate notes (later sections win), horizontal-plan.md, vertical-plan.md, research-brief.md, grill-record.md, `.pHive/CONTEXT.md`, `.pHive/project-profile.yaml`, `.pHive/cross-cutting-concerns.yaml`, `.pHive/cycle-state/ui-complexity-scoring.yaml`, code under `src/`, `test/`, `docs/`, and `/pantheon/code/portunus/ui`.

---

## Part 1: Executive Summary

**What we're building.** Epic 1 takes Ariadne from a single-viewport BFS crawler with no UI to a crawler that captures screenshots and structure facts at any set of viewports, explores in a deterministic priority order (`bounded`, `full` and `flows` modes) under a run queue, stores **raw** measurements per state, flow and app, and shows them in a loopback Next.js UI. Users can rank, drill into and compare those measurements, edit priorities, accept suggested flows, and watch long crawls. Every score in the UI is computed **at read time** from raw values and a selectable `scoring-curves` version. Until Epic 2 derives real anchors, no production curves exist, so every leaf shows `uncalibrated`, families and complexity read "not yet calibrated", and the UI ranks by raw leaf values.

**Why.** The north star is to judge and help clean designs, starting with flayr. That needs per-metric numbers we can trust before any combined heuristic. Epic 1 builds the capture, structure and flow machinery and the UI, and ships the contracts Epic 2 needs to calibrate continuously, rate flows and features, and crawl signed-in flayr without a schema v3.

**How the founder's feedback shaped this outline.**
- **The epics are split** (H/V gate, 2026-11-20). Accessibility, design consistency, calibration crawls, ratings and signed-in flayr move to Epic 2, so the Epic 1 tree has five families: Items, Groupings, Levels, Connectivity and Path cost. Schema v2 still carries every Epic 2 field now, nullable (§3b #1).
- **Calibration is continuous** (founder, 2026-11-20). This replaces "freeze v1" everywhere. Epic 1 ships `scores.json` as raw values only, a pure read-time tree, a curves store holding immutable versions, a `current` pointer, and per-request curves selection. Epic 2 adds derive → re-grade diff → accept.
- **Anchors are derived, never hand-seeded** (§3b #2). Epic 1 ships no production curves. The tree is proven with a test-only curves file under `test/fixtures/`.
- **One `/design` pass (G1)** covers every view in both epics (§3b #11), so Epic 2 inherits approved designs.

**Locked decisions** (affirmed in Part 8a, not re-asked): raw-only scores with read-time scoring; one schema bump to v2 carrying the full §3b #1 list with no v3; only crawls take the machine-wide lock; an uncommitted overlay for accepted flows and priorities, with `flows export` as the only path to the tracked config; robots.txt honoured for every target, with a reasoned opt-out for our own targets; robots-disallowed and excluded links recorded as blocked edges; the crawler as the single writer of `suggestions.json`; D10 frontier and per-mode budget semantics; the UI reads through `src/read` and writes only through the CLI; Next.js config tracing for `src/read` with a `packages/read` fallback; default theme only; no weights; Cogulator and the graph view as droppable stretch.

**Strategy in five sentences.** Contracts land thinly and early. Step 1a pins schema v2, the raw `scores.json` and the read library, and pushes one leaf end to end, so a broken contract fails at the step that introduced it. Every crawl follows one policy from 1b on: structure facts, robots and excluded edges come before the first real flayr data (1c), and every story that edits `src/crawler.ts` runs in a single serialized chain (Part 6). The UI shell (1d) follows the G1 design and security gate, and each later step adds one view or panel. The frontier, modes and queue (2a) arrive before flayr full-mode chunks, which therefore run unattended, and those chunks are what Epic 2's calibration exit rule (5 completed chunks) waits on.

**Remaining input conflicts and how this outline resolves them:**
- Design §3 Slice 2 puts the curves version inside `configs/<target>.measure.json`. Read-time selection supersedes that: curves never enter the measure config or its hash.
- §3b #8 says the UI never writes tracked files, which conflicts with committed `curves/scoring-curves@N.json` written by a UI-triggered derive. Decision 1 (Part 8) resolves this.
- Design §3 lists `inputs` twice in the Items leaves. This outline pins one `items.inputs` leaf.

```
PRODUCT GOALS:
  Success metrics:
    - Fixture: a 3-viewport set; rank states and flows by any raw leaf per viewport and scope; every
      number drills to its inputs; covered by node:test and axe-clean Playwright e2e.
    - Determinism: the same crawl twice gives the same order; resume equals an uninterrupted run.
    - flayr signed-out: 3-viewport set + queued full-mode chunks, measured, browsable; 5-chunk hand-off (Decision 8).
    - A curves switch re-grades with no re-measure (proven with the test curves file).
  Non-goals (Epic 2 or later): a11y/consistency families, calibration, SEQ ratings, signed-in flayr, visual, weights, Guide, Diff, distribution.
  Stakeholders: founder (G1, rankings review, Part 8 sign-off); Epic 2 planners (Part 9 contracts).
```

---

## Part 2: Detailed Approach

### 2.0 Pinned contracts (interfaces only)

These shapes are binding for story writers. A story may add **private** helpers, but it may not rename, retype or drop a pinned field without a planning change. Paths are where the types live.

#### C1. Schema v2 (`src/model.ts`, mirrored in `SQL_SCHEMA` at `src/store.ts:28` and `docs/graph-schema.md`)

Every new field ships in story `schema-v2-contract` (1a), present and nullable until the step that fills it. Readers keep rejecting other versions (`readGraphJson`, `src/store.ts:20`; `docs/graph-schema.md:14`).

```ts
export const SCHEMA_VERSION = 2;
export type RiskKind = 'destructive' | 'outbound' | 'form-submit' | 'session' | 'download'
  | 'robots' | 'excluded';                 // new blocked-edge kinds: never fetched, never traversed
export type ViewportClass = 'desktop' | 'tablet' | 'mobile' | 'custom';
export type CrawlMode = 'bounded' | 'full' | 'flows';

export interface Screenshot {              // filled 1a; path relative to the run dir: screens/<stateId>.webp|png
  path: string; kind: 'full-page'; format: 'webp' | 'png';   // png when pageHeight > 16383
  width: number; height: number;           // CSS px (scale: 'css')
  scrollX: number; scrollY: number;        // scroll at capture; boxes stay in page coordinates
}
export interface Landmark {                // filled 1b
  role: 'banner' | 'navigation' | 'main' | 'complementary' | 'contentinfo' | 'search' | 'form' | 'region';
  name: string | null; box: Box;
}
export interface StepMarkers {             // filled 1b; text e.g. "Step 2 of 3"
  ariaCurrentStep: boolean; text: string | null; current: number | null; total: number | null;
}
export interface StyleSample {             // filled by Epic 2 (5b); computed value -> element count
  sampled: number; fontSizes: Record<string, number>; fontFamilies: Record<string, number>;
  textColors: Record<string, number>; spacing: Record<string, number>;   // margin / padding / gap
}
export interface ContrastSample {          // filled by Epic 2 (5a)
  fg: string; bg: string; fontSizePx: number; fontWeight: number; box: Box; controlKey: string | null;
}
export interface AuditViolation {
  rule: string; impact: 'minor' | 'moderate' | 'serious' | 'critical' | null; count: number; boxes: Box[];
}
export interface AuditEngineResult {       // rawPath: full engine output in audits/<stateId>.<engine>.json
  engine: 'axe' | 'ibm'; version: string; sec: number; violations: AuditViolation[];
  rawPath: string | null; error: string | null;
}
export interface StateAudits {
  engines: { axe: AuditEngineResult | null; ibm: AuditEngineResult | null };
  contrast: { wcag2Failures: number; apcaFailures: number;
              failing: { sample: number; wcag2Ratio: number; apcaLc: number }[] } | null;
}
export interface RawControl {              // collector output (src/browser/collect.js); v1 fields unchanged, plus:
  required: boolean | null; groupId: string | null; landmark: number | null; navLandmark: number | null;
}
export interface RawPage {                 // v1 fields unchanged, plus:
  landmarks: Landmark[] | null; stepMarkers: StepMarkers | null;
  styles: StyleSample | null; contrastSamples: ContrastSample[] | null;   // null until Epic 2 collects them
}
export interface Control {                 // v1 fields unchanged, plus (copied from RawControl):
  required: boolean | null;                // required or aria-required
  groupId: string | null;                  // 'list:3' | 'table:0' | 'grid:1'
  landmark: number | null; navLandmark: number | null;   // indices into State.landmarks (innermost; enclosing nav)
}
export interface State {                   // v1 fields unchanged; depth = min hops found so far (D10)
  screenshot: Screenshot | null; landmarks: Landmark[] | null; stepMarkers: StepMarkers | null;
  styles: StyleSample | null; contrastSamples: ContrastSample[] | null; audits: StateAudits | null;
}
export interface RobotsMeta {
  fetched: boolean; status: number | null; optOut: boolean; optOutReason: string | null;
  crawlDelaySec: number | null; disallowedHits: number;   // the one counter of robots aborts
}
export interface SnapshotMeta {            // v1 fields unchanged, plus:
  viewport: Viewport & { class: ViewportClass }; crawlSet: string | null; mode: CrawlMode;
  theme: string;                           // 'default' only in this epic
  configHash: string;                      // canonical resolved crawl config, minus outDir and storageState
  measureConfigHash: string | null;        // measure config used for flows-mode goals
  exemplar: 'good' | null;                 // set by Epic 2's exemplar batch
  robots: RobotsMeta | null;
}
export interface CrawlStats {              // v1 fields unchanged, plus:
  screenshotSec: number; auditSec: number | null; styleSec: number | null;
  checkpointSec: number;                   // time spent writing checkpoint.json (R3)
}
```

**Fold rule (one rule, pinned).** Fold facts are never captured or stored. Measure derives every fold-scope leaf from the stored boxes and `Snapshot.viewport`: a control is in the fold when `visibility !== 'hidden' && box.y < viewport.height && box.x < viewport.width` (boxes are page coordinates). The stored `Control.visibility: 'folded'` stays as it is (`collect.js:161-162`). It is documented in `docs/graph-schema.md` as the collector's legacy flag, and no leaf reads it.

The outline adds two fields to the §3b #1 list. `rawPath` keeps audit engine detail out of the schema, so Epic 2 can't be forced into a v3 by an engine's output format (Part 7, F1). `stats.checkpointSec` makes the endless-crawl checkpoint cost measurable (R3).

#### C2. `scores.json` (member) and `scores-set.json` (set) (`src/measure/scores.ts`)

```ts
export type FamilyId = 'items' | 'groupings' | 'levels' | 'connectivity' | 'path'
  | 'accessibility' | 'consistency' | 'visual';              // last three registered by Epic 2
export type LeafLevel = 'state' | 'flow' | 'app';
export type LeafId = `${FamilyId}.${string}`;                // e.g. 'items.controls'; always a real family
export type QualifiedLeafId = `${LeafId}@${LeafLevel}`;      // e.g. 'connectivity.compactness@app'
export type LeafScope = 'fold' | 'page' | 'whole';           // 'whole' = graph, flow and app leaves
export type Coverage = 'complete' | 'partial' | 'unexplored';
export interface CoverageCounts { complete: number; partial: number; unexplored: number }

export interface LeafValue {               // value: raw, in the leaf's unit; null unless status 'ok'
  value: number | null; status: 'ok' | 'n/a' | 'failed';
  coverage: Coverage | null; error: string | null;          // coverage: structural leaves only
}
export interface LeafDef {                 // registry entry (src/measure/leaves/registry.ts)
  id: LeafId; family: FamilyId; level: LeafLevel; unit: string;
  scopes: LeafScope[]; curve: 'log-normal' | 'linear-clamped'; bounds?: [number, number];
  informational: boolean;                  // shown, never averaged (e.g. levels.discoveryDepth)
  since: number;                           // registry version that introduced the leaf
}
export interface LeafRegistry { registryVersion: number; leaves: LeafDef[] }  // bumped when a leaf is added
export interface ResolvedMeasureConfig {   // what measure actually used, embedded in scores.json
  measureConfigVersion: 1; target: string; sourcePath: string | null;
  flows: (FlowDecl | JoinedFlowDecl)[];    // file flows + overlay-accepted flows at measure time
  presets: Record<string, EnginePreset>; presetFor: Record<ViewportClass, string>; levelsK: number;
}
export interface ScoresFile {
  scoresVersion: 1; snapshotId: string; crawlSet: string | null; viewportClass: ViewportClass;
  graphHash: string;                       // sha256 of graph.json bytes
  measureConfigHash: string; measureConfig: ResolvedMeasureConfig;   // as used (grill H4)
  measureVersion: string;                  // leaf-extraction code version only
  registryVersion: number;                 // leaf registry version at measure time
  measuredAt: string;
  states: Record<string, {                 // key: state id (signature)
    route: string; title: string; coverage: Coverage;
    leaves: Record<LeafId, Partial<Record<LeafScope, LeafValue>>>;
  }>;
  flows: Record<FlowId, FlowRecord>;
  app: { leaves: Record<LeafId, LeafValue>; completenessByFeature: Record<FeatureId, CoverageCounts> };
}
export interface FlowRecord {
  id: FlowId; name: string; kind: 'auto' | 'config' | 'joined'; status: 'resolved' | 'not-found';
  path: FlowPath | null; fewestHops: number | null;
  leaves: Record<LeafId, LeafValue>;       // path.* leaves (scope 'whole')
  timings: Record<string, PathTiming>;     // engine id -> timing (A always; B when S1 lands)
}
export interface SetScoresFile {
  scoresVersion: 1; setId: string; measuredAt: string;
  members: { snapshotId: string; viewportName: string; viewportClass: ViewportClass;
             scoresHash: string; graphHash: string }[];
  sameRoute: Record<string, Record<string, string[]>>;      // route+dialogs+tabs key -> snapshotId -> state ids
  featureCompleteness: Record<FeatureId, Record<string, CoverageCounts>>;
}
```

**Additions made during execution (path-selection-leaves, 2026-11-23).** Additive to C2; no C2 name changed.

```ts
export interface ScoresFile {             // C2 fields as above, plus:
  flowsError?: string;                    // present only when the flows pass failed as a whole: the reason.
  timingErrors?: Record<FlowId, Record<string, string>>;  // cogulator-engine-b-spike: optional, raw only; flow id -> engine id -> reason when one engine failed on a flow (no sqlite mirror).
}                                         // `flows` is then {} ("not measured", not "no flows"). Raw: no score.
```

Also recorded by that story: measure runs path-cost engines synchronously (`FlowEngine` in `src/measure/leaves/path-cost.ts`), a deviation from C5's async `PathCostEngine.time()`. Engine A's two forms share one `timePath`. An engine that must be awaited needs measure to become async first.

`scores.json` carries no curves version and no leaf scores, so a new curves version never makes it stale. Within `states`, `flows` and `app`, leaves are keyed by `LeafId`, and the container implies the level. Anchors, UI columns and anything mixing levels use `QualifiedLeafId`. `scores.sqlite` mirrors the file (one `leaf_values` table with a `level` column, plus `flows`), is built fresh and renamed per D2, and has no other consumer in Epic 1.

**Staleness** is detected at read time:

```ts
export type StaleReason =
  | 'graph-changed'                        // graph.json hash differs: re-measure required
  | 'measure-config-changed'               // flows/presets differ: re-measure required
  | 'measure-version-changed'              // extraction code changed: re-measure required
  | 'leaves-added';                        // registryVersion is older: still valid, new leaves absent
```

Only extraction-code changes bump `measureVersion`. Adding a leaf bumps `registryVersion`, so older snapshots show `leaves-added`: their existing values stay valid, the new leaf shows as "not measured", and a re-measure fills it.

**Epic 1 leaf registry** (fold + page for per-state DOM leaves, `whole` otherwise; `docs/measure.md` is the catalogue):
- Items @state: `items.controls`, `items.actions`, `items.inputs`, `items.links`, `items.navigation`, `items.requiredInputs`, `items.riskyActions`, `items.hiddenControls`, `items.headings`, `items.textLength`, `items.textDensity`, `items.openDialogs`, `items.choiceCostSec` (Cockburn 2007)
- Groupings @state: `groupings.landmarks`, `groupings.clusters`, `groupings.headingsPerSection`, `groupings.listTableGroups`, `groupings.maxGroupSize`
- Levels: `levels.minSteps@state`, `levels.discoveryDepth@state` (informational), `levels.shareAtLevelK@app`
- Connectivity: `connectivity.outDegree@state`, `connectivity.inDegree@state`, `connectivity.deadEnd@state`, `connectivity.betweenness@state`, `connectivity.compactness@app`, `connectivity.stratum@app`
- Path cost @flow: `path.steps`, `path.clicks`, `path.typing`, `path.selects`, `path.scrolls`, `path.screens`, `path.branches`, `path.seconds`, plus `path.fewestHops` (informational)

#### C3. Scoring curves, the `current` pointer and read-time scoring (`src/measure/curves.ts`, `src/measure/curves-store.ts`, `src/measure/tree.ts`)

```ts
export type AnchorKey = `${QualifiedLeafId}|${ViewportClass}|${LeafScope}`;
export interface Anchor {
  curve: 'log-normal' | 'linear-clamped';
  simple: number; typical: number;         // leaf units; simple -> 0.1, typical -> 0.5 (inverted Lighthouse)
  sources: { simple: string[]; typical: string[] };          // crawl-set ids
  n: { simple: number; typical: number };
  statistic: { simple: 'median' | 'p10'; typical: 'median' };
  flags: ('exemplar-thin')[];
}
export interface CurvesFile {              // immutable once written; name is the identity
  name: string;                            // 'scoring-curves@N'
  version: number; basedOn: string | null;
  treeVersion: 'basic-average@1';
  createdAt: string; createdBy: 'ariadne curves derive' | 'test';
  derivation: { from: string[]; rule: string; fixtureExcluded: boolean } | null;
  anchors: Partial<Record<AnchorKey, Anchor>>;
  contentHash: string;
}
export interface CurrentPointer {          // curves store: current.json
  current: string | null;                  // null until Epic 2 accepts a version
  history: { name: string; acceptedAt: string; acceptedBy: string }[];
}
export type CurvesSelection = 'current' | 'none' | string;   // a version name

export interface ScoredInput {             // one subject's raw leaves, as read from scores.json
  level: LeafLevel; subjectId: string;     // state id | flow id | 'app'
  viewportClass: ViewportClass; scope: LeafScope;          // 'whole' for flow and app subjects
  leaves: { id: QualifiedLeafId; scope: LeafScope; value: LeafValue }[];  // fold/page + the state's whole leaves
}
export interface ScoredLeaf {
  id: QualifiedLeafId; scope: LeafScope; raw: LeafValue; score: number | null;
  calibration: 'calibrated' | 'uncalibrated' | 'n/a'; anchor: Anchor | null;
}
export interface ScoredFamily {
  family: FamilyId; score: number | null; label: 'basic-average';
  reason: null | 'uncalibrated' | 'failed-leaf' | 'no-applicable-leaves';
  leaves: ScoredLeaf[]; excludedLeaves: QualifiedLeafId[];  // applicable but uncalibrated
}
export interface ScoredSubject {           // one state x scope, one flow, or the app
  complexity: number | null; label: 'basic-average';
  families: ScoredFamily[];
  included: FamilyId[]; excluded: { family: FamilyId; reason: string }[];
  curves: string | null; treeVersion: 'basic-average@1';
}
export interface ScoredSnapshot {          // what loadScores returns; Epic 2's re-grade diff compares two of these
  snapshotId: string; viewportClass: ViewportClass;
  curves: string | null; selection: CurvesSelection; treeVersion: 'basic-average@1';
  states: Record<string, { route: string; title: string; coverage: Coverage;
                           fold: ScoredSubject; page: ScoredSubject }>;
  flows: Record<FlowId, ScoredSubject>;
  app: ScoredSubject;
  raw: ScoresFile;                         // unchanged raw values, for drill-down
}
export function scoreSubject(input: ScoredInput, curves: CurvesFile | null): ScoredSubject;
export function scoreSnapshot(raw: ScoresFile, curves: CurvesFile | null, sel: CurvesSelection): ScoredSnapshot;
```

**Roll-up rules (Decision 2).**
- **Leaves.** A family's score is the unweighted mean of its applicable, non-informational, **calibrated** leaf scores. An `n/a` leaf has weight 0. A leaf with no anchor in the selected version, such as one newly registered after that version was derived, is **excluded** from its family: it shows as `uncalibrated` in `excludedLeaves` and doesn't null the family.
- **Families.** A `failed` leaf makes its family `null` (`failed-leaf`). A family with no calibrated leaves is `null` (`uncalibrated`).
- **Complexity.** The unweighted mean of the families that have a score. The families left out are listed in `excluded`.
- **Scopes.** `whole` leaves join both the fold and the page roll-up of their state.
- **No curves.** With selection `none`, or `current` while the pointer is null, every leaf is `uncalibrated` and every family is `null`.

The store location (`ARIADNE_HOME/curves/` plus committed exports) is Decision 1.

#### C4. StateMatcher, flow config and priorities (`src/measure/matcher.ts`, `src/measure/config.ts`)

```ts
export type TextPattern =
  | string                                 // exact, or glob when it contains '*' (any run of characters);
                                           // case-insensitive after normalizeName (src/signature.ts:40)
  | { re: string; flags?: string };        // explicit regex; no '/.../' string convention
export interface StateMatcher {            // all present fields must match (AND); at least one field
  route?: TextPattern;                     // against normalizeRoute output (src/signature.ts:22)
  title?: TextPattern;
  heading?: TextPattern;                   // any heading
  dialog?: TextPattern;                    // any open dialog name
  control?: { role?: string; name: TextPattern };   // in `to`: the last step presses it (may be blocked)
}
export interface MatchablePage { route: string; title: string; headings: string[]; dialogs: string[];
  controls: { role: string; name: string }[] }      // built from a live RawPage or a stored State
export function matches(m: StateMatcher, p: MatchablePage): boolean;

export type FlowId = string;               // config: declared id; auto: `auto:${stateId}`
export interface FlowDecl {
  id: FlowId;                              // slug, unique per target, never reused (ratings key on it)
  name: string;
  from?: StateMatcher;                     // default: the start state
  to: StateMatcher; via?: StateMatcher[];
}
export interface JoinedFlowDecl {
  id: FlowId; name: string;
  segments: { role: string; config: string; from?: StateMatcher; to: StateMatcher; via?: StateMatcher[] }[];
  seam: 'role-switch';                     // declared, shown, never crawled (§3b #4)
}
export interface MeasureConfig {           // configs/<target>.measure.json (no curves version)
  measureConfigVersion: 1; target: string;
  flows: (FlowDecl | JoinedFlowDecl)[];
  presets: Record<string, EnginePreset>;
  presetFor: Record<ViewportClass, string>;
  levelsK: number;                         // share of states at levels >= k
}
export interface PrioritiesFile {          // configs/<target>.priorities.json (baseline)
  prioritiesVersion: 1; target: string;
  rules: { match: { route: TextPattern } | { feature: FeatureId }; weight: number }[];  // weight may be < 0
}
```

Match precedence when several states satisfy `from` or `to`: the lowest approximate cost wins, then fewer hops, then the lower discovery order. The same order applies to `via`.

#### C5. PathCostEngine (`src/measure/engines/types.ts`)

```ts
export interface PathStep {
  from: string; to: string | null;         // to null = blocked last step
  action: ActionRef; control: Control | null; blocked: boolean; segment: number;
}
export interface FlowPath { flowId: FlowId; steps: PathStep[]; seams: number[];
  viewport: Viewport & { class: ViewportClass } }
export interface Operator { op: 'K' | 'P' | 'B' | 'H' | 'M' | 'TAP' | 'SCROLL' | 'CHOICE' | 'R';
  seconds: number; step: number; note: string | null }
export interface EnginePreset {
  name: string; touch: boolean; klm: { K: number; B: number; H: number; M: number; R: number };
  fitts: { a: number; b: number }; tap: { a: number; b: number };
  scroll: { perViewportSec: number }; choice: { model: 'cockburn-2007' };
}
export interface PathTiming { seconds: number; operators: Operator[]; engine: string; version: string }
export interface PathCostEngine {          // id: 'A' (klm) | 'B' (cogulator)
  readonly id: string; readonly version: string;
  time(path: FlowPath, preset: EnginePreset): Promise<PathTiming>;
}
```

Path selection is Dijkstra over traversable edges with an approximate per-step cost, then an exact re-time of the chosen path by every engine. Engines never pick their own paths (grill H5).

#### C6. `suggestions.json` and `overlay.json`

```ts
export type SuggestRule = 'verb' | 'form-submit' | 'wizard' | 'create-dialog' | 'betweenness-entry';
export interface Suggestion {
  id: string;                              // sha256(canonical(to) + '|' + routePrefix).slice(0, 16)
  routePrefix: string;                     // route prefix of the evidence state; part of the id
  name: string; from: StateMatcher; to: StateMatcher;
  evidence: { rule: SuggestRule; stateId: string; detail: string }[];   // capped at 5
  featureId: FeatureId | null;             // display and grouping only; never part of the id
  score: number;
  firstSeenAt: string; snapshotId: string;
}
export interface SuggestionsFile {         // runs/<id>/suggestions.json; single writer: the crawler
  suggestionsVersion: 1; snapshotId: string; crawlSet: string | null;
  suggestions: Suggestion[];               // never removed; no status field; rewritten atomically
}
export interface Overlay {                 // ARIADNE_HOME/targets/<target>/overlay.json (uncommitted)
  overlayVersion: 1; target: string; updatedAt: string;
  priorities: { id: string; match: PrioritiesFile['rules'][number]['match']; weight: number;
                source: 'cli' | 'ui'; at: string }[];
  acceptedFlows: (FlowDecl & { fromSuggestion: string | null; priority: number | null; acceptedAt: string })[];
                                           // from a suggestion: id = `sugg-${suggestionId.slice(0, 8)}`
  suggestionStatus: Record<string, { status: 'accepted' | 'rejected'; priority: number | null; at: string }>;
}
```

`overlayHash` is the sha256 of the overlay's canonical JSON. Only the CLI writes the overlay (`writeFileAtomic`, `src/store.ts:9`). Ranking and the display cap happen at read time, never by deleting entries.

Suggestion ids hash the `to` matcher plus the route prefix and never `navLandmark` or the feature id. A nav-membership change would otherwise re-key every suggestion and orphan its overlay status. **C6 amendment (flow-suggester optimize round, planner decision):** in `canonical(to)` a string `route` pattern is only lower-cased (as route matching compares it), with no `normalizeName` digit fold and no 80-character cut; names (title, heading, dialog, control name) still pass through `normalizeName`. `normalizeRoute` already makes numeric segments `:id`, so `/step-1` vs `/step-2` and `/reports/q1` vs `/reports/q2` stay distinct ids. An accepted suggestion becomes a `FlowDecl` with id `sugg-<first 8 hex of the suggestion id>`. `ariadne flows rename <id> <newId>` may rename it only while no rating references it; it checks `ARIADNE_HOME/ratings/<target>.jsonl` when that file exists (Epic 2), and in Epic 1 it always may.

#### C7. `features.json` and `walkthroughs.json` (`src/measure/features.ts`, `src/crawl/walkthrough.ts`)

```ts
export type FeatureId = string;            // `${routePrefix}|${normalizeName(navLabel) ?? ''}`
export function featureIdFor(routePrefix: string, navLabel: string | null): FeatureId;  // shared with the live approximation
export interface Feature {
  id: FeatureId; name: string; routePrefix: string; navLabel: string | null;
  states: string[]; flows: FlowId[];
  coverage: CoverageCounts & { ratio: number };
}
export interface FeaturesFile { featuresVersion: 1; snapshotId: string; graphHash: string;
  derivedAt: string; features: Feature[]; unassigned: string[] }
export interface Walkthrough {
  flowId: FlowId; status: 'reached' | 'not-found' | 'pending';
  reachedState: string | null; path: ActionRef[]; statesExplored: number;
  fallbackUsed: boolean; featureId: FeatureId | null;
}
export interface WalkthroughsFile { walkthroughsVersion: 1; snapshotId: string; walkthroughs: Walkthrough[] }
```

#### C8. Checkpoint v2 and the priority frontier (`src/crawl/frontier.ts`; replaces `Checkpoint` at `src/crawler.ts:19-23`)

```ts
export interface FrontierEntry {
  stateId: string; priority: number;       // higher first
  seq: number;                             // discovery counter; ties broken by lower seq
  depth: number;
  parts: { user: number; goal: number; novelty: number; depthPenalty: number };
}
export interface CheckpointV2 {
  checkpointVersion: 2;
  graph: Graph; sigParts: Record<string, SignatureParts>;
  frontier: { entries: FrontierEntry[]; nextSeq: number; seenRouteTemplates: string[] };
  mode: CrawlMode; phase: 'flows' | 'full' | null;          // --flows-first progress
  configHash: string; overlayHash: string | null;
  chunk: { index: number; completed: number; startedAt: string;   // completed: the ONE chunk counter
           usage: { timeSec: number; newStates: number } };       // (per member snapshot)
  totals: { states: number; timeSec: number };
  walkthroughs: Walkthrough[] | null;
}
export interface FrontierWeights { goal: number; novelty: number; depthPenalty: number }  // config: frontier.*
```

The priority is the sum of matched user weights, the goal heuristic and the novelty bonus, minus `depthPenalty × depth`. In `bounded` mode with no priorities and no flows, every part is 0 and the order is pure `seq`, which is today's FIFO (`src/crawler.ts:146`). A v1 checkpoint is rejected on `--resume` with a clear message.

#### C9. Jobs registry and run queue (`src/jobs.ts`, `src/crawl/queue.ts`; `ARIADNE_HOME/jobs/`, `ARIADNE_HOME/queue/`)

Every long-running CLI command registers a job, whether or not it goes through the queue. The UI polls one registry for all of them.

```ts
export type JobKind = 'measure' | 'crawl-set-chunk'
  | 'exemplar-batch' | 'curves-derive' | 'curves-accept';  // last three: Epic 2 registers handlers
export interface QueueJob {                // ARIADNE_HOME/queue/<id>.json, IMMUTABLE once written
  jobVersion: 1; id: string;               // `${UTC stamp}-${rand4}`
  kind: 'crawl-set-chunk' | 'exemplar-batch';   // only lock-taking work is queued
  target: string; setId: string | null; createdAt: string; createdBy: 'cli' | 'ui';
  args: string[];                          // validated `crawl` argv (no shell)
  repeat: { until: 'frontier-empty' | 'once'; maxChunks: number | null };
}
export type JobErrorCode = 'stale-graph' | 'lock-held' | 'invalid-config' | 'not-found'
  | 'running' | 'cancelled' | 'crashed' | 'internal';
export interface JobStatus {               // ARIADNE_HOME/jobs/<id>.json, MUTABLE, rewritten atomically
  id: string; kind: JobKind;               // queued jobs share the QueueJob id
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; cycle: number;  // +1 per re-queue
  queuedAt: string; startedAt: string | null; finishedAt: string | null;
  pid: number | null; heartbeatAt: string | null;   // a dead pid + stale heartbeat => 'failed'/'crashed'
  cancelRequested: boolean;                // set via the jobs/<id>.cancel sentinel; the owner honours it
  member: string | null;                   // crawl-set member (viewport) this cycle runs
  lastRunDir: string | null; exitCode: number | null; error: { code: JobErrorCode; message: string } | null;
  progress: { phase: string; done: number; total: number | null;
              frontier?: number; states?: number; coverage?: CoverageCounts } | null;
  checkpointSec: number | null;            // last chunk's checkpoint time (R3)
}
export interface LockHandle { readonly path: string; release(): void }   // proof the caller holds the lock
export interface WorkerContext {
  lock: LockHandle; home: string; runsRoot: string;   // lock: acquired ONCE by the worker for this cycle
  log(m: string): void; shouldStop(): boolean;  // cancel sentinel, SIGTERM
  updateStatus(p: Partial<JobStatus>): void;
}
export interface JobHandler { kind: QueueJob['kind']; run(job: QueueJob, ctx: WorkerContext): Promise<JobStatus> }
export interface CrawlSetOptions {
  config: CrawlConfig; viewports: ViewportSpec[]; mode: CrawlMode; flowsFirst: boolean;
  resumeSetId: string | null; member: string | null;     // member: run only this viewport (queue cycles)
  sessionLimitSec: number | null; totals: { states: number | null; timeSec: number | null };
}
export function runCrawlSet(opts: CrawlSetOptions & { lockHeld?: LockHandle }): Promise<CrawlSetManifest>;
```

**Rules.**
- **Single lock owner.** `acquireLock` (`src/lock.ts`) is **not re-entrant**: a second call from the same live pid throws `LockError` (R22). The worker acquires once per cycle and passes the `LockHandle` to `runCrawlSet({ lockHeld })`, and the runner skips acquiring when it gets one. `ariadne crawl` without a handle acquires for itself (the call moves from `src/cli.ts:45` into the runner). One worker at a time (`queue/worker.lock`). The worker never spawns `ariadne crawl`.
- **A chunk is one crawl-set member's session.** A `crawl-set-chunk` cycle advances exactly one member (one viewport) by one `--session-limit` session, rotating desktop → tablet → mobile across cycles.
- **One chunk counter.** The count of completed chunks lives only in each member's `CheckpointV2.chunk.completed`. `JobStatus` and the progress view read it and never keep their own count.
- **Re-enqueue is a new status cycle.** The `QueueJob` file never changes. After each chunk, a repeating job gets `cycle + 1`, `state: 'queued'` and a new `queuedAt`, which sends it to the tail of the FIFO (ordered by `queuedAt`). This is round-robin fairness with no new job id.
- **Kinds.** Signed-in chunks are `crawl-set-chunk` jobs whose config carries a `storageState`. `measure` registers a job (no queue, no lock) so the UI can poll its progress.

#### C10. Crawl set and viewports (`src/crawl/crawl-set.ts`, `src/crawl/breakpoints.ts`, `src/config.ts`)

```ts
export type ViewportSpec = 'desktop' | 'tablet' | 'mobile' | 'phone' | 'auto'
  | `${number}x${number}` | `${number}x${number},touch`;
export interface ResolvedViewport extends Viewport { class: ViewportClass; source: 'preset' | 'custom' | 'auto' }
export interface CrawlSetManifest {        // runs/sets/<setId>/set.json
  setVersion: 1; id: string;               // `${target}-${role}-set-${UTC stamp}`
  target: string; role: string; mode: CrawlMode; configPath: string; configHash: string;
  createdAt: string; viewports: ResolvedViewport[];
  members: { viewportName: string; snapshotId: string | null; runDir: string | null;
             status: SnapshotMeta['status'] | 'pending' }[];
  status: 'pending' | 'running' | 'complete' | 'unfinished';
  breakpoints: BreakpointReport | null;
}
export interface BreakpointReport {
  url: string; source: 'stylesheets' | 'matchMedia' | 'mixed'; unreadableSheets: number;
  widths: number[]; bands: { min: number; max: number | null; pick: number }[];
}
```

#### C11. Read library and CLI write surface (`src/read/index.ts`, `src/cli/json.ts`)

```ts
export interface ReadApi {
  listCrawlSets(): CrawlSetSummary[]; listSnapshots(): SnapshotSummary[]; loadGraph(id: string): Graph;
  loadScores(id: string, o?: { curves?: CurvesSelection }): ScoredSnapshot & { stale: StaleReason | null };
  loadSetScores(setId: string): SetScoresFile; loadFeatures(id: string): FeaturesFile | null;
  loadWalkthroughs(id: string): WalkthroughsFile | null;
  loadSuggestions(setId: string): (Suggestion & { status: 'new' | 'accepted' | 'rejected'; viewports: string[] })[];
  loadOverlay(target: string): Overlay | null; loadQueue(): { jobs: QueueJob[]; status: JobStatus[] };
  loadJob(id: string): JobStatus | null; listJobs(o?: { active?: boolean }): JobStatus[];
  loadProgress(runDir: string): JobStatus['progress'];
  listCurves(): { name: string; current: boolean }[]; loadCurves(name: string): CurvesFile;
  screenshotPath(snapshotId: string, stateId: string): string;   // throws outside the runs root
  sameRoute(setId: string, snapshotId: string, stateId: string): Record<string, string[]>;
}
export interface CrawlSetSummary {
  id: string; target: string; role: string; mode: CrawlMode; createdAt: string;
  status: CrawlSetManifest['status']; running: boolean;             // running = an active job targets it
  members: SnapshotSummary[];
}
export interface SnapshotSummary {
  id: string; target: string; role: string; viewportName: string; viewportClass: ViewportClass;
  crawlSet: string | null; status: SnapshotMeta['status']; states: number; edges: number;
  coverage: CoverageCounts; chunksCompleted: number;                // from CheckpointV2.chunk.completed
  scores: { present: boolean; stale: StaleReason | null };
}
export interface CliEnvelope<T> { ok: boolean; data?: T; jobId?: string;
  error?: { code: JobErrorCode; message: string } }               // every subcommand's --json output
```

**Additions made during execution (ui-crawl-sets-list, 2026-11-22).** Additive to the shapes above; no C11 name changed.

```ts
export interface CrawlSetSummary {        // C11 fields as above, plus:
  readable: true;                         // the readable side of CrawlSetListing
  viewports: CrawlSetViewport[];          // one row per set.json viewport, manifest order
  scoresSetStale: boolean;                // scores-set.json member hashes no longer match
}
export interface CrawlSetViewport { name: string; class: ViewportClass; width: number; height: number;
  isMobile: boolean; hasTouch: boolean; source: 'preset' | 'custom' | 'auto';
  status: CrawlSetMember['status']; snapshotId: string | null }
export interface UnreadableCrawlSet { id: string; createdAt: string; running: boolean; readable: false }
export type CrawlSetListing = CrawlSetSummary | UnreadableCrawlSet;
// ReadApi: listCrawlSets(): CrawlSetListing[]; listRuns(): { sets: CrawlSetListing[]; others: SnapshotSummary[] };
// NoScoresError extends NotFoundError: loadScores throws it only for an existing snapshot with no scores.json.
```

- `readable` (with `UnreadableCrawlSet`): the G1 brief (view 1a) lists a set whose `set.json` cannot be read as "Could not read this set"; a discriminated union keeps made-up target, role or mode values out of the UI.
- `viewports`: `members: SnapshotSummary[]` cannot hold a pending member (it has no snapshot) or a viewport's size and touch flag, which the members table shows for every row.
- `scoresSetStale`: the "Stale scores" badge also fires when `scores-set.json` no longer matches a member's `graph.json` or `scores.json` bytes, which no member's own `StaleReason` says.

**Additions made during execution (ui-states-table, 2026-11-22).** Additive to C11; no C11 name changed.

```ts
// ReadApi (createReadApi() methods, id-only, NotFoundError on any refusal):
leafQuantiles(setId: string, o: { viewportClass: ViewportClass; scope: 'fold' | 'page' }): LeafQuantiles;
loadSetViewports(setId: string): { id: string; target: string; role: string; viewports: CrawlSetViewport[] };
// module exports of src/read/index.ts:
export const LEAF_REGISTRY: LeafRegistry;                 // a deep-frozen copy of REGISTRY
export { familiesCounted, leavesCounted };                // the tree's "k of n" rules (src/measure/tree.ts), pure
type LeafQuantiles = Record<QualifiedLeafId, Record<string /* `${snapshotId}:${stateId}` */, number>>;
```

- `leafQuantiles`: outline 3a computes the "relative" colour's within-set quantile in `src/read/scores.ts`, but C11 named no function for it; mid-rank (below + 0.5 × equal) / n over the class's members, cached by content.
- `loadSetViewports`: the States table's member tabs need a set's viewport rows, and `listCrawlSets()` would read every member graph of every set on each request; this reads `set.json` only.
- `LEAF_REGISTRY`: the column picker groups leaves by family and headers show units, from the leaf registry, which the UI cannot import directly; a frozen copy so no caller can change what Measure reads.
- `familiesCounted` / `leavesCounted`: the table's "k of n families" and "k of n leaves" come from the tree's own rule, so the UI holds no scoring logic.
- `listRuns`: the home view needs the sets and the snapshots outside them; one pass reads each member graph once instead of twice.
- `NoScoresError`: "not measured" must not be inferred from an error message, since a refused path throws the same message.
- `chunksCompleted` reads a finished snapshot's `checkpoint.json` only past its first 64 bytes when they open with `"checkpointVersion": 2` as the first key, so a `CheckpointV2` writer keeps the C9 field order (`checkpointVersion` first). A running snapshot's checkpoint is read whole anyway.

**Additions made during execution (ui-flows, ui-engine-ab, 2026-11-23).** Additive to C11; no C11 name changed.

```ts
// ReadApi (createReadApi() methods, id-only, NotFoundError on any refusal):
flowQuantiles(setId: string, o: { viewportClass: ViewportClass }): FlowQuantiles;
// module exports of src/read/index.ts:
export function isFlowId(v: unknown): v is FlowId;          // a declared slug (FLOW_ID_RE) or auto:<16 hex>
export function flowTimingLabel(scores: Pick<ScoresFile, 'measureConfig' | 'viewportClass'>, timing: Pick<PathTiming, 'engine' | 'version'>): string;
export const ENGINE_B_SECONDS_KEY = 'timings.B@flow';
type FlowQuantiles = LeafQuantiles & { readonly 'timings.B@flow'?: Record<string /* `${snapshotId}:${flowId}` */, number> };
```

- `isFlowId` (ui-flows): Flow detail takes a flow id from the URL; it must be checked against the config's slug rule or `auto:<state id>` before any lookup, like every other id C11 takes.
- `flowQuantiles` (ui-flows): the Flows table colours raw `path.*` cells by within-set quantile, as `leafQuantiles` does for state leaves; flow leaves live in `scores.json` `flows`, which `leafQuantiles` does not read.
- `flowTimingLabel` (ui-flows): rule (c) needs every seconds figure labelled with the engine, version and preset in force; the preset rule and `timingLabel` live in `src/measure/engines`, which the UI cannot import. It reads the engine and version off the stored timing, so engine B is labelled without importing `cogulator.ts`.
- `ENGINE_B_SECONDS_KEY`, the `timings.B@flow` key and `FlowQuantiles` (ui-engine-ab): the Flows table's optional "B seconds (relative)" column is coloured by within-set rank like the raw cells, but engine B's total is not a leaf, so `flowQuantiles` ranks `timings.B.seconds` under its own key. The story said "do not change C11"; that was overridden, because the alternative was computing quantiles in the UI, which every view forbids.

`src/read/` never imports `node:sqlite`. `readGraphJson` moves from `src/store.ts:20` into a JSON-only **`src/read/graph-json.ts`**, which `src/store.ts` re-exports for existing callers, so the Next bundle never pulls in `node:sqlite` (R6). Roots come from `src/paths.ts`: `ARIADNE_HOME` (default `~/.ariadne`, set under `/pantheon` by `scripts/env.sh`) and the runs root (`ARIADNE_RUNS`, else the config `outDir`, default `runs`). They never come from request input.

---

### Phase 1a: Thin real proof (host rule, v2 capture, one raw leaf)

**Goal:** a v2 snapshot with a screenshot per state, and one raw leaf measured and ranked through `src/read`, all under `/pantheon`. **Depends on:** nothing. **Stories:** `host-rule-env`, `schema-v2-contract`, `screenshot-capture`, `read-lib-core`, `measure-skeleton`.

**Changes**
1. **`src/lock.ts`.** `defaultLockPath()` (`:8`) resolves `ARIADNE_LOCK` → `ARIADNE_HOME/crawl.lock` → `~/.ariadne/crawl.lock` (D4 amended; grill C1).
2. **`scripts/env.sh`** *(new)* exports `TMPDIR`, `ARIADNE_HOME`, `PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `UV_CACHE_DIR` and a sandbox `HOME`, all under `/pantheon`. **`src/paths.ts`** *(new)* resolves the roots and confines paths.
   **Early check, first task of `host-rule-env`:** the repo has no `node_modules` today, so Playwright 1.64.1 hasn't been verified locally. Under `env.sh`, run `npm install` and `npx playwright install chromium`, then confirm that the installed types and runtime accept `screenshot({ type: 'webp', quality: 100, scale: 'css', animations: 'disabled', fullPage: true })` and `Request.isNavigationRequest()`. Record the result in the story. If any of it fails, 1a's screenshot plan (PNG-only) or 1b's enforcement point changes before those stories start.
3. **`src/model.ts`, `src/store.ts`, `docs/graph-schema.md`.** The full C1 bump, in one story. New SQL columns are JSON text for nested shapes (`screenshot_json`, `landmarks_json`, `step_markers_json`, `styles_json`, `contrast_samples_json`, `audits_json`). Controls get `required`, `group_id`, `landmark`, `nav_landmark`. Snapshots get `viewport_class`, `crawl_set`, `theme`, `mode`, `config_hash`, `measure_config_hash`, `exemplar` and `robots_json`.
4. **`src/crawler.ts`.** `addState()` (`:452`) is synchronous and called from `initRoot()` (`:285`) and `explore()` (`:682`); it becomes async, or capture moves to both call sites (story writers pick one; the test covers both paths). The trailing `sleep(actionDelayMs)` in `settle()` (`:377`) moves to before each action (grill H2). Shots are full-page WebP at quality 100 with `animations: 'disabled'` and `scale: 'css'`, or PNG when `pageHeight > 16383`. Masks cover `signature.ignoreSelectors` regions, `screenshots.maskSelectors` and every `input[type=password]`. Capture time goes to `stats.screenshotSec` and counts against the budget (grill U3). Checkpoint write time goes to `stats.checkpointSec`.
   **Minimal fixture change, owned by `screenshot-capture`:** `test/fixtures/server.ts` gains one page taller than 16,383 px (the PNG fallback) and a password field on an existing page (the mask). `fixture-app-v2` (1b) later extends this, never replaces it.
5. **`src/config.ts`.** `screenshots: boolean` (`:91-92`, default `false` at `:158`, never read) becomes `screenshots: { enabled: boolean; maskSelectors: string[] }`, default enabled. A bare boolean is accepted and normalised (grill V4).
6. **`src/read/`** *(new)*: `listSnapshots`, `loadGraph`, `screenshotPath` (C11), and `graph-json.ts`, the JSON-only `readGraphJson` that `src/store.ts` re-exports. No module under `src/read/` imports `node:sqlite`, and a test asserts it.
7. **`src/measure/`** *(new)*: `scores.ts` (C2 types, writer, staleness), `leaves/registry.ts` (C2 `LeafDef`), `leaves/items.ts` with only `items.controls` (fold, page), and `index.ts`. **`src/cli.ts`**: a `measure <run-dir>` subcommand; `summarize` reads v2.

**Interfaces:** C1 (all), C2 (member file, `app` block empty), C11 (subset).

**Validation:** the Playwright API check passes; v2 JSON and SQLite round-trip of every field, nulls included; v1 rejected; one screenshot per new state; the tall page falls back to PNG; sampled boxes fall inside the image; password masked; risky controls unpressed and mutating requests aborted (crawl-safety); the sandbox `HOME` stays empty after `npm test`; `measure` runs while another process holds the lock; hand-counted ranking; a changed `graph.json` reports `graph-changed`. **What could silently break:** a box-to-image misalignment if the shot happens after a scroll. The test compares `scrollY` with the box origin.

### Phase 1b: One crawl policy (fixture v2, structure facts, robots.txt, excluded edges)

**Goal:** every crawl records structure facts and honours robots.txt, and excluded and disallowed links become blocked edges. **Depends on:** 1a. **Stories:** `fixture-app-v2`, `collector-structure-facts`, `robots-txt-respect`, `excluded-route-edges`.

**Changes**
1. **`test/fixtures/server.ts`** (53 lines today, 3 pages) splits into **`test/fixtures/pages/*.ts`** *(new)*, keeping 1a's tall page and password field and planting every other feature up front: a required-field form; a 3-step wizard ("Step n of m", `aria-current="step"`) ending on a risky Publish; a dead end; a hub; a page taller than 16,383 px; a CSS breakpoint at 900 px; landmarks, lists and tables; a nav with feature subtrees; a "Create …" dialog; `robots.txt` with a Disallow route (including a query-string rule), a JS navigation into it, a `history.pushState` soft navigation into it, and a 5xx variant; an excluded route linked from a page with no other exits. For Epic 2 it also plants a low-contrast block, small tap targets, a11y and style issues, and a second small exemplar site (`test/fixtures/exemplar-site.ts`).
2. **`src/browser/collect.js`** adds the raw structure facts: `required`/`aria-required`, landmarks with boxes, `groupId`, the `landmark` and `navLandmark` indices, and step markers. Nothing derived.
3. **`src/crawl/robots.ts`** *(new)* implements RFC 9309:
   - Fetch once per origin (GET, cached in the run dir) and match the `userAgentSuffix` token, then `*`; the longest match wins.
   - Rules match the URL **path plus query** (percent-encoding normalised). That is why robots can't reuse the `excludeRoutes` check, which tests the pathname only (`src/crawler.ts:110-111`).
   - A 4xx means allow all. A 5xx or network error means disallow all (fail closed).
   - `Crawl-delay` only raises `actionDelayMs`.
4. **`src/crawler.ts`.**
   - **Hard navigations.** The interceptor (`context.route('**/*')`, `:239`) aborts navigation requests (`req.isNavigationRequest()`) to disallowed URLs with `blockedbyclient` and counts them in `Snapshot.robots.disallowedHits`. When an action's main-frame navigation then fails with `net::ERR_BLOCKED_BY_CLIENT`, the crawler records a `robots` blocked edge, not an `actionsFailed`.
   - **Soft navigations** (Next.js client routing, `pushState`) send no navigation request. After every action the crawler checks `page.url()` against robots. On a disallowed URL it records a `robots` blocked edge, discards the new state without collecting or screenshotting it, and returns to the source state through `reach()`.
   - **Recording.** `candidateActions()` (`:90`) keeps its contract: it still returns only pressable candidates and skips excluded hrefs (the drop at `:111`) and robots-disallowed hrefs. `explore()` emits the blocked edges (`activated: false`, `to: null`, `risk: 'excluded' | 'robots'`, `targetUrl`), mirroring its risky-control loop (`:592-599`).
5. **`src/config.ts`** adds `safety.respectRobots` (default `true`) and `safety.robotsOptOutReason`. An opt-out without a reason fails validation.

**Interfaces:** C1 `Landmark`, `StepMarkers`, `RobotsMeta`, `RiskKind`.

**Validation:**
- Structure facts equal a hand-written list per fixture page.
- The fixture request log proves the disallowed route is never fetched, including through the JS navigation. The query-string rule matches. The `pushState` route yields a `robots` edge and no state. A blocked main-frame navigation is not counted in `actionsFailed`.
- 5xx gives no crawl; 4xx allows all; `Crawl-delay` raises the delay.
- The excluded route shows as a blocked edge, and its page is not an unexplained dead end.
- The crawl-safety checklist passes.

**What could silently break:** an interceptor that aborts sub-resources (images, CSS) on a disallowed path. The test asserts only navigations are aborted.

### Phase 1c: Viewports, crawl sets and the flayr re-crawl

**Goal:** configurable viewports, `auto` breakpoints, crawl sets, set-level measure, and flayr signed-out at three viewports. **Depends on:** 1b. **Stories:** `viewport-presets-crawl-sets`, `breakpoints-auto`, `measure-crawl-set-input`, `flayr-signed-out-recrawl`.

**Changes**
1. **`src/config.ts`.** `DEFAULT_VIEWPORTS` (`:97-100`; desktop 1280x800 and phone today) becomes desktop 1440x900, tablet 768x1024 (touch) and mobile 390x844 (touch), with `phone` as an alias for mobile. `ViewportSpec` parsing follows C10.
2. **`src/crawl/breakpoints.ts`** *(new)* reads `CSSMediaRule.media` from same-origin sheets and falls back to `matchMedia` probes at common widths for cross-origin ones. **`src/cli.ts`** adds `breakpoints <url>`.
3. **`src/crawl/crawl-set.ts`** *(new)* runs the viewports in sequence under **one** lock acquisition (`src/cli.ts:45` moves into the set runner, which skips acquiring when it receives a `lockHeld` handle, C9). It stamps `crawlSet` and `viewport.class` into each member and writes `runs/sets/<setId>/set.json` (C10).
4. **`src/measure/index.ts`.** `measure <crawl-set>` measures every member and writes `scores-set.json` (C2).
5. **`configs/flayr-signed-out.json`** records `respectRobots`, or `false` with a reason if flayr's robots.txt blocks the crawl, plus mask selectors. **`docs/runs/`** gets the 3-viewport summary with per-step timings.

**Validation:** a set groups 3 snapshots under one lock and one id; a custom `WxH` is honoured; `auto` finds 900 px both from sheets and from probes; the set file lists member hashes; the wizard's Publish is never pressed at any viewport. Manual: the flayr set runs on dragon through `env.sh`, and its timings size the 2a chunk budgets.

### Gate G1: `ui:major` design pass + `security:plan-audit` (UI scope)

Story `ui-design-pass` has no dependencies and can start at once. It produces one `/design` pass over the full 18-item G1 view list in the vertical plan. Epic 1 views are designed at full fidelity. **Epic 2 views (items 13–17**: calibration inspector, calibration review with derive/diff/accept, SEQ prompt, people's-ease columns, ratings list; plus the a11y layers of item 12 and the Visual A/B) are **wireframe fidelity only** and are re-reviewed at Epic 2's planning gate. The design brief pins:
- **Pre-calibration colour.** Until a curves version is selected, cells are coloured by a **within-set quantile per leaf**, labelled "relative". The palette is visibly distinct from the calibrated-score palette, so nobody mistakes a rank for a score. Both palettes are colourblind-safe and carry a legend.
- **Columns.** A column picker grouped by family, with presets (e.g. "Overview", "Items", "Structure", "Flows"). Views show at most 7 information groups at once.
- **ScreenshotOverlay.** Encoding never relies on colour alone: each layer uses a pattern or outline style. Boxes are keyboard-focusable, with a parallel text list of the same items. Each layer has its own legend.
- **Viewport switcher.** Designed states for a match, **no match** ("no same-route state in tablet") and **several matches** (a chooser).
- **Long actions** (Measure, enqueue, and Epic 2's derive/accept). Designed states for queued, progress, cancel, and each `JobErrorCode`, all driven by the jobs registry (C9).

The security review signs off: loopback bind, the Host check on all methods, path traversal, read-lib packaging, and every UI write path (measure, enqueue, cancel, priorities, accept/reject, and Epic 2's derive/accept and rate). It must resolve before `ui-scaffold-guards`.

### Phase 1d: UI shell

**Goal:** a loopback, axe-clean UI listing crawl sets, with state detail, the box overlay, the fold line and a viewport switcher. **Depends on:** 1c, 1a, G1. **Stories:** `ui-scaffold-guards`, `ui-read-lib-bridge`, `ui-crawl-sets-list`, `ui-state-detail`, `ui-viewport-switcher`.

<figure data-placeholder="Crawl sets list with unfinished-crawl and stale-scores badges; State detail with screenshot, control-box overlay, fold line and viewport switcher (from the G1 /design pass)"></figure>

**Changes**
1. **`ui/`** *(new)* is Next.js 16 standalone modelled on `portunus/ui` (which pins `next` 16.3.0). **`ui/proxy.ts`** checks Host on **all** methods, departing from portunus on purpose because GET serves screenshots (grill H6). **`ui/lib/host-guard.ts`** requires a same-origin JSON request for writes. **`ui/scripts/check-bind.mjs`** enforces 127.0.0.1. **`ui/lib/ariadne.ts`** spawns the CLI with an argument array, like `portunus/ui/lib/portunus.ts`. **`ui/e2e/`** puts a stub `ariadne` in `ui/e2e/fixtures/bin/` and runs an axe scan on every page.
   **`ui-scaffold-guards` also owns job polling**: `ui/app/api/jobs/[id]/route.ts` (GET status via `loadJob`; POST cancel spawns `ariadne jobs cancel <id>`), a `useJob(id)` polling hook and a `JobProgress` component covering every designed state. `ui-measure-action` (3a) and `ui-crawl-progress` (2b) reuse them; they don't build their own.
2. **`ui/next.config.mjs`.** portunus's config sets only `output: 'standalone'`, so this part is **new ground, not modelled on portunus**: `outputFileTracingRoot` at the repo root, external-dir support and `turbopack.root`. **`ui/tsconfig.json`** maps `@ariadne/read` to `../src/read/index.ts` with `allowImportingTsExtensions`. If tracing fails, the fallback is a `packages/read` workspace, recorded in D8.
3. **`src/read/`** adds `listCrawlSets()` with status, `sameRoute()`, staleness and the jobs reads (`loadJob`, `listJobs`). **`src/cli.ts`** adds `ui` and `jobs list|cancel`.
4. **`ScreenshotOverlay`** follows the G1 brief: pattern or outline encoding per layer, keyboard-focusable boxes, a parallel text list, a legend per layer, and a layer API (`{box, kind, label}[]`) that Epic 2 extends. **`ViewportSwitcher`** implements the match, no-match and several-matches states.

**Validation:** e2e on a production standalone build, which proves `src/read` was traced and that `node:sqlite` isn't bundled; every view renders fixture data; overlay boxes align and are reachable by keyboard; the switcher's no-match and several-matches states render; a stub job walks through queued, running, cancelled and an error code; the fold line sits at the viewport height; zero axe violations; a non-loopback Host on GET gets 403; `../` ids get 404. **What could silently break:** a dev-mode pass that hides a tracing failure. Only the prod build is tested.

### Phase 2a: Priority frontier, modes, depth semantics, run queue

**Goal:** a deterministic best-first frontier, the D10 modes and budgets, and a run queue serializing long crawls. **Depends on:** 1c. **Stories:** `statematcher-flow-config`, `priority-frontier`, `depth-semantics-best-first`, `crawl-mode-full`, `crawl-run-queue`, `flayr-signed-out-full-chunks`.

**Changes**
1. **`src/measure/matcher.ts`, `src/measure/config.ts`** *(new)*: C4 types, validation, and `matches()` over `MatchablePage`, so live and stored evaluation share one code path.
2. **`src/crawl/frontier.ts`** *(new)* replaces `queue: string[]` (`src/crawler.ts:146`) and the `loop()` shift (`:556`). The checkpoint becomes C8.
3. **Depth.** `State.depth` becomes the min hops found so far. A shorter path re-keys the queued entry, and explored states are not re-explored. The replay guard in `reach()` (`depthGuard > maxDepth + 2`, `:493`) becomes a separate `replayChainLimit`.
4. **Modes** (D10 table, horizontal L3):
   - `bounded` keeps today's caps across resumes (`elapsedBefore` `:149`, `timeUp()` `:190`).
   - `full` ignores the 200/6/1800 DEFAULTS, requires `--session-limit` as `chunk.timeSec` (wall time, `sessionOver()` `:177-178`), takes optional `--total-states` and `--total-time`, and treats `maxDepth` as a soft penalty.
5. **`src/jobs.ts`, `src/crawl/queue.ts`** *(new)*: the C9 jobs registry, `queue add|list|rm|run` and `jobs list|cancel`. The worker holds one `LockHandle` per cycle, rotates crawl-set members, and re-queues repeating jobs as new status cycles. **`docs/decisions.md`**: D10, plus D4 amended (only crawls lock; the queue; one lock owner).
6. **Serialization.** `statematcher-flow-config` (live matching hook) and `priority-frontier` both edit `src/crawler.ts`. They run strictly after 1c's `viewport-presets-crawl-sets`, never alongside the 1b/1c crawl-safety stories (the crawler chain in Part 6).

**Validation:**
- Two identical fixture crawls give the same state order, and a priority reorders it.
- `bounded` with no priorities equals the v1 BFS order.
- A later shorter path lowers `depth`.
- Full mode empties the fixture frontier across forced chunks, with the DEFAULTS untouched in config.
- Two queued jobs run in sequence while `measure` runs alongside.
- Two `queue run` invocations: the second exits with `lock-held`.
- The worker's lock handle reaches the set runner, which never calls `acquireLock` again.
- A repeating job rotates desktop → tablet → mobile across cycles with the same job id.
- `chunk.completed` increments once per finished member session.
- Resuming mid-frontier gives the same result as an uninterrupted run.

**What could silently break:** checkpoint rewrite cost. The full graph is rewritten after every state, so `stats.checkpointSec` and `JobStatus.checkpointSec` expose it for `performance:audit`.

### Phase 2b: Overlay, priorities editor, crawl progress

**Goal:** live priorities through the uncommitted overlay, plus progress and enqueue in the UI. **Depends on:** 2a, 1d. **Stories:** `target-overlay-cli`, `ui-priorities-editor`, `ui-crawl-progress`.

<figure data-placeholder="Priorities editor (pattern, weight, source) and Crawl progress view (running chunk, frontier size, coverage, queue, start/resume set)"></figure>

**Changes:** `src/crawl/overlay.ts` *(new)* holds the C6 overlay read/write and hash. At each checkpoint the crawler re-reads the overlay and re-scores the frontier when `overlayHash` changes. The CLI gains `priorities list|set|rm --target`. The read lib gains `loadOverlay`, `loadQueue` and `loadProgress`. The UI gains the Priorities editor and Crawl progress (enqueue through `queue add`; the returned job id is polled with 1d's `useJob`/`JobProgress`, including cancel).

**Validation:** a priority set mid-crawl changes the fixture order at the next checkpoint; `git status` is clean after e2e; a cross-origin POST gets 403; editor and enqueue round-trip through the stub CLI.

### Phase 2c: Feature inventory and `--mode flows`

**Goal:** `features.json`, goal-directed walkthroughs with not-found reporting, and the Features view. **Depends on:** 2a, 1b, 1d. **Stories:** `feature-inventory`, `crawl-mode-flows`, `ui-features-view`.

<figure data-placeholder="Features table: feature, states, coverage ratio, flows with reached / not-found badges"></figure>

**Changes:**
- **`src/measure/features.ts`** *(new)*: C7 plus `featureIdFor()`, from nav membership (`navLandmark`) and route-prefix subtrees; dialogs and wizards belong to the feature they were reached from.
- **`src/crawl/walkthrough.ts`** *(new)*:
  - The goal heuristic scores matcher-term overlap with control names and routes, plus route-prefix progress.
  - The fallback expands the goal's live route-prefix feature.
  - `--flows-first` runs the `flows` phase, then `full`.
- Results go to `walkthroughs.json`.

**Validation:** features equal a hand list, with stable ids across two crawls; flows mode reaches the wizard's Publish in fewer explored states than full mode; an unreachable declared flow is reported `not-found` and shown.

### Phase 3a: Curves, read-time tree, Items, Groupings, States table

**Goal:** every Items and Groupings leaf stored raw; a sortable States table; the read-time tree proven. **Depends on:** 1d, 1b. **Stories:** `curves-lognormal`, `metric-tree-rollup`, `leaves-items`, `leaves-groupings`, `ui-states-table`, `ui-measure-action`.

<figure data-placeholder="States table: column picker grouped by family with presets (at most 7 info groups), raw leaf columns coloured by within-set quantile labelled 'relative' (palette distinct from scores), viewport and scope toggles, group-by-route, legend, 'not yet calibrated' family/complexity columns, curves selector, Measure action with job progress/cancel/error states"></figure>

**Changes:**
- **`src/measure/curves.ts`** ports Lighthouse `getLogNormalScore` (Apache-2.0 header kept), inverted, plus the clamped linear map.
- **`src/measure/curves-store.ts`** *(new)* holds the C3 store, the pointer and `resolve(selection)`.
- **`src/measure/tree.ts`** is a pure `scoreSubject()`.
- **`src/measure/leaves/items.ts`** and **`groupings.ts`** use geometric clustering of control boxes. **`test/fixtures/curves/scoring-curves@0-test.json`** is the test-only curves file.
- `loadScores` applies the tree at read time with the selected curves.
- The UI gets the States table, a curves selector showing "none (uncalibrated)" while no versions exist, and the Measure action (`measure` registers a job; the UI reuses `useJob`/`JobProgress`).
- **Pre-calibration colour.** Each raw-leaf cell gets its **within-set quantile for that leaf** (computed in `src/read/scores.ts` across the set's members at the selected viewport class and scope). It is labelled "relative" and drawn in a palette distinct from the score palette. Once a curves version is selected, calibrated cells switch to the score palette and uncalibrated ones stay "relative".
- Docs: D7 and `docs/measure.md`.

**Validation:** `getLogNormalScore` parity with Lighthouse's own examples; unweighted means; `n/a` excluded; a failed leaf or a missing anchor gives a null family; no curves gives `uncalibrated`; switching the test curves changes scores with no re-measure; a leaf missing from the test curves is excluded from its family, not nulling it; quantile colouring is hand-checked on a 3-state set; every Items and Groupings leaf matches hand counts on fixture pages for both scopes, with fold membership from the pinned box rule; Measure clears the stale badge.

### Phase 3b: Levels, Connectivity, coverage, tree panel, App overview

**Goal:** structural families with coverage, the drillable tree panel, the App overview and viewport compare. **Depends on:** 3a, 2c. **Stories:** `leaves-levels-connectivity`, `coverage-flags`, `ui-metric-tree-panel`, `ui-viewport-compare`, `ui-app-overview`.

<figure data-placeholder="Metric-tree panel (complexity, families, leaves with raw value, unit, anchor, score or 'uncalibrated') and App overview (compactness, stratum, share at levels >= k, completeness by feature)"></figure>

<figure data-placeholder="Viewport compare: the same route side by side at desktop, tablet and mobile, with per-viewport leaf values, 'same route' (not 'same state') labelling, and the no-match and several-matches states"></figure>

**Changes:**
- **`src/measure/coverage.ts`** *(new)* lands **first**. It reads only snapshot facts (`explored`, `actionsCapped`), assigns `complete | partial | unexplored` per state, and computes complete-by-feature from `features.json`. The structural leaves consume it.
- **`src/measure/graph.ts`** *(new)* builds a graphology `MultiDirectedGraph` over traversable edges only (`activated` and `to != null`). `robots` and `excluded` edges are never traversable.
- **`leaves/levels.ts`** and **`leaves/connectivity.ts`**:
  - Betweenness comes from `graphology-metrics`.
  - Compactness and stratum are Botafogo, checked against hand-computed graphs.
  - A dead end is counted only on `complete` states, with excluded and robots exits not counted.
- The UI gets the tree panel, side-by-side viewports and the App overview.

**Validation:** hand-built graphs; a partial-crawl fixture flags unexplored states and doesn't count them as dead ends (grill H1); overview figures equal the `app` block.

### Phase 4a: Flows and engine A path cost

**Goal:** auto and config flows, resolved and timed by engine A, with the Flows UI. **Depends on:** 3b, 2a. **Stories:** `flows-resolve`, `path-cost-engine-a`, `path-selection-leaves`, `ui-flows`.

<figure data-placeholder="Flows table across viewports; Flow detail with step thumbnails, operator breakdown in 'relative seconds' (never presented as real time), blocked last control highlighted, joined-flow seam marker"></figure>

**Changes:**
- **`src/measure/flows.ts`** resolves flows by C4 precedence, allows a blocked last step, builds joined flows from two crawl sets with the seam shown, and adds one `auto:<stateId>` flow per state.
- **`src/measure/engines/types.ts`** holds C5. **`engines/klm.ts`** is engine A: KLM (touch-KLM on touch viewports), Fitts from boxes, a scroll operator for targets outside the current viewport, M placed by KLM rules, and choice time from `items.choiceCostSec`.
- **`leaves/path-cost.ts`** handles Dijkstra on the approximate cost, the exact re-time, and fewest hops.
- **`configs/flayr.measure.json`** *(new)* gets presets and an empty `flows` list (Epic 2 adds the four key flows). Docs: `docs/flows.md`.

**Validation:** matcher precedence, cheapest of many, blocked last step, auto flows to every state, and a joined two-segment fixture flow summed with its seam; KLM, Fitts and scroll on hand-computed paths, and touch-KLM on mobile; the wizard's Publish is highlighted as blocked.

### Phase 4b: Suggestions and the accept loop

**Goal:** rule-based suggestions written by the crawler, with an overlay-backed accept loop feeding the live crawl. **Depends on:** 4a, 2b, 2c. **Stories:** `flow-suggester`, `flows-accept-cli`, `ui-suggestions-panel`.

<figure data-placeholder="Suggestions panel: ranked suggestions deduped across viewports, evidence, Accept / Reject / Priority actions, rejected list"></figure>

**Changes:**
- **`src/measure/suggest.ts`** has the five rules, the C6 ids and scoring.
- Betweenness for the betweenness-entry rule is computed incrementally or every N states, which keeps per-state cost bounded (`performance:audit`).
- The crawler hook runs on each new state and rewrites `suggestions.json` atomically; the CLI prints new ones.
- The CLI adds `flows list|accept|reject <id> [--priority n]` (writing the overlay; accept creates a `FlowDecl` with id `sugg-<shortid>`), `flows rename <id> <newId>` (allowed only while unrated, C6) and `flows export --target` (writing `configs/<target>.measure.json`, run only by a person).
- The read lib gains `loadSuggestions(setId)`, and the UI gains the panel.

**Validation:** each rule fires on its planted page; duplicates collapse within a run and across viewports; ids are unchanged when a nav label changes; an accepted suggestion becomes `sugg-<shortid>`, and renaming it works while unrated; an accept during a running fixture crawl changes the frontier at the next checkpoint; the CLI and UI never write `suggestions.json`; `flows export` output validates; the suggester never presses anything.

### Phase S1 (stretch): Cogulator engine B

**Depends on:** 4a. **Stories:** `cogulator-engine-b-spike` (2-day timebox, droppable), `ui-engine-ab`. `src/measure/engines/cogulator.ts` *(new)* is a git dependency (not on npm). It times the **same** `FlowPath` behind C5, and Flow detail shows A and B side by side. If Cogulator can't run headless under tsx, the deliverable is a spike report in `docs/decisions.md` and the UI story is dropped.

### Phase S3 (stretch): App graph view

**Depends on:** 3b, 1d. **Stories:** `ui-graph-view`, `ui-graph-color-filter`. Cytoscape and elkjs (in a Web Worker) draw route compound nodes, an inferred-edge toggle and focus+neighbourhood. Nodes are coloured by any raw leaf now, and by family or complexity once Epic 2 accepts curves, on the colourblind-safe scale. Test sizes: the fixture, and manually flayr at about 500 nodes / 1.1k edges.

---

## Part 3: Verification Plan

Tools are node:test via tsx with Playwright Chromium against the fixture (`npm test`, `--test-concurrency=1`), Playwright Test with `@axe-core/playwright` for `ui/` on a production standalone build with a stub `ariadne`, and `npm run typecheck`, all inside `scripts/env.sh`. Platforms are Chromium at desktop 1440x900, tablet 768x1024 touch and mobile 390x844 touch, plus a custom `WxH` and `auto` (fixture breakpoint at 900 px).

- **Phase 1a.** *Automated:* Playwright API check (webp/scale/animations/isNavigationRequest); v2 JSON+SQLite round-trip (all C1 fields, nulls); v1 rejected; screenshot per state, boxes inside image, password mask, tall page -> PNG; crawl-safety fixture log; sandbox-HOME guard; measure with lock held elsewhere; items.controls hand counts (pinned fold rule); graph-changed staleness; src/read imports no node:sqlite. *Manual:* open the tall fixture page's PNG.
- **Phase 1b.** *Automated:* facts vs hand list; robots (Disallow, path+query rule, JS nav, pushState soft nav -> robots edge + no state, ERR_BLOCKED_BY_CLIENT not in actionsFailed, 4xx, 5xx, Crawl-delay, opt-out reason); excluded/robots edges emitted by explore(); only navigations aborted.
- **Phase 1c.** *Automated:* set of 3 under one lock; WxH; auto via sheets and via probes; scores-set hashes. *Manual:* flayr set on dragon; per-step timings recorded in docs/runs/.
- **Phase 1d.** *Automated:* prod-build e2e of every view, axe 0; bind test; Host 403 on GET; traversal 404; overlay keyboard focus + text list; switcher no-match / several-matches; stub job through queued/running/cancelled/error code. *Manual:* browse the flayr set across viewports.
- **Phase 2a.** *Automated:* determinism; BFS equivalence; depth re-key; full-mode chunks; caps; resume equivalence; queue FIFO by queuedAt; second worker -> lock-held; lock handle passed, never re-acquired; member rotation; chunk.completed single counter; measure concurrent with a running job; v1 checkpoint rejected. *Manual:* flayr full chunks from the queue under load limits; job status timings.
- **Phase 2b.** *Automated:* mid-crawl priority reorders at checkpoint; git status clean; cross-origin 403.
- **Phase 2c.** *Automated:* feature ids stable across crawls; flows mode cheaper than full; not-found shown.
- **Phase 3a.** *Automated:* Lighthouse parity; tree rules (uncalibrated leaf excluded, failed leaf nulls); curves switch without re-measure; leaves-added staleness; quantile 'relative' colour; every Items and Groupings leaf on hand-built pages, both scopes; Measure clears stale badge.
- **Phase 3b.** *Automated:* coverage from explored/actionsCapped alone; levels/dead ends/compactness/ stratum on hand graphs; partial-crawl fixture; viewport compare states.
- **Phase 4a.** *Automated:* matcher precedence; cheapest-of-many; blocked last step; auto flows; joined flow + seam; KLM/Fitts/scroll hand paths; touch-KLM on mobile.
- **Phase 4b.** *Automated:* each rule fires; cross-viewport dedupe; ids stable across nav-label change; accept -> sugg-<shortid>, rename while unrated; accept changes frontier; single writer; export validates; suggester presses nothing.
- **S1.** *Automated:* shared path gets two timings (or a spike report).
- **S3.** *Automated:* e2e on fixture graph (axe 0). *Manual:* flayr ~500 nodes render time.

| Acceptance criterion | Test type | Tool | Phase |
|---|---|---|---|
| Nothing written outside `/pantheon` (sandbox `HOME` empty) | Integration guard | node:test | 1a |
| v2 carries every §3b #1 field; v1 rejected | Unit round-trip | node:test | 1a |
| One screenshot per new state; boxes align; masks applied | Integration | node:test + Playwright | 1a |
| Risky controls never pressed; mutating requests aborted (every crawler change) | Integration | node:test fixture log | 1a, 1b, 2a, 2c, 4b |
| Robots honoured (path+query) at the interceptor, on JS and pushState navigation | Integration | node:test fixture log | 1b |
| Excluded and disallowed links recorded as blocked edges | Integration | node:test | 1b |
| Crawl set of 3 viewports under one lock; `auto` finds 900 px | Integration | node:test | 1c |
| UI loopback-only, Host-checked on GET, traversal-safe | e2e + bind script | Playwright, `check-bind.mjs` | 1d |
| Same inputs give the same crawl; bounded equals BFS | Integration | node:test | 2a |
| Full mode ignores DEFAULTS, chunked, resumable | Integration | node:test | 2a |
| Only crawls take the lock; one lock owner; queue serializes and rotates members | Integration | node:test | 2a |
| Long actions show progress, cancel and error codes via the jobs registry | e2e | Playwright + stub CLI | 1d, 2b, 3a |
| Pre-calibration colour is a labelled within-set quantile, distinct palette | Unit + e2e | node:test, Playwright | 3a |
| Overlay re-read at checkpoint reorders the frontier | Integration | node:test | 2b |
| UI never writes tracked files | e2e | Playwright + `git status` | 2b, 4b |
| Declared flow reached or reported not-found | Integration + e2e | node:test, Playwright | 2c |
| Read-time scoring; curves switch without re-measure | Unit | node:test | 3a |
| Every leaf equals a hand-computed answer | Unit | node:test | 3a, 3b, 4a |
| Unexplored states never counted as dead ends | Unit | node:test | 3b |
| Joined flow summed with seam shown, never crawled | Unit + e2e | node:test, Playwright | 4a |
| Suggestions single-writer, stable ids across viewports | Integration | node:test | 4b |
| Every UI page axe-clean; colourblind-safe legend present | e2e | Playwright + axe | 1d–4b |

**Not verified, and why:**
- **Absolute predicted seconds.** KLM and Fitts constants are borrowed; flow times are relative (research brief §5).
- **Calibrated scores on real data.** No production curves exist until Epic 2. The test curves file proves the mechanism, not the values.
- **Breakpoint detection on arbitrary real sites.** `auto` is an assist; explicit viewports always work.
- **Load testing of the UI.** Internal, tiny scale. `performance:audit` (post-exec) covers read-time scoring on flayr-sized sets instead.
- **Cogulator correctness** beyond producing a timing on shared paths (stretch spike).
- **Robots behaviour on third-party sites.** That is Epic 2's G2 scope. Epic 1 tests robots on the fixture and on flayr only.

---

## Part 3b: Cross-Cutting Concerns

**Error handling.** Crawl errors keep today's shape: per-action failures counted in `stats.actionsFailed`, and fatal errors exit non-zero with the run left resumable. Measure isolates failures per leaf: a throwing leaf becomes `status: 'failed'` with `error`, the run continues, and the family goes `null` at read time. That way one bad leaf never blocks a table, and it never hides inside a partial mean. Every CLI subcommand has `--json` returning the C11 envelope with stable `JobErrorCode` values (`stale-graph`, `lock-held`, `invalid-config`, `not-found`, `running`, `cancelled`, `crashed`, `internal`). Long commands record the same codes in their `JobStatus`, and the UI maps them to the designed error states, never showing raw stderr. A job whose pid has died and whose heartbeat is stale is marked `failed`/`crashed` by the next reader that writes (the worker or `jobs list`), so the UI never polls a ghost forever. Read-lib functions return `null` for missing optional artifacts (`features.json` before 2c) and throw only on corruption or a version mismatch. The UI shows a version mismatch as "re-measure needed", not as a crash.

**Migration.** Schema v1 → v2 is a clean break. `runs/` is empty today (research brief §4), readers reject v1 as before, and v1 checkpoints are rejected on `--resume` with a message telling the user to re-crawl. `configs/flayr-signed-out.json` keeps validating: the `screenshots` boolean shorthand is normalised, and `respectRobots` defaults to `true`. Every new artifact carries its own version field (`scoresVersion`, `featuresVersion`, `overlayVersion`, `jobVersion`, `setVersion`, `checkpointVersion`), so later changes are detected rather than misread.

**Rollback.** Work lands on `feat/ui-complexity-scoring` one step per commit, each a working state. Reverting a step's commits restores the previous working Ariadne. The exception is schema v2 (1a), which everything after it depends on; it can't be rolled back alone, so it is the most heavily tested story. Runtime rollback for a bad crawl is just `--resume` from the last checkpoint or deleting the run dir. `ARIADNE_HOME` artifacts (overlay, queue, curves pointer) are plain JSON that a person can edit or delete.

**Performance.** Five costs are known: screenshot encode and I/O per state (`stats.screenshotSec`, in the budget); the checkpoint rewrite of the whole graph after every state on endless crawls; incremental betweenness for the suggester; read-time scoring of a flayr-sized set (about 500 states × ~30 leaves × 2 scopes × 3 viewports, roughly 90k leaf scorings per table request, where the cost is JSON parse, not maths); and the Cytoscape layout at about 1.1k edges (S3). The read lib caches parsed `scores.json` by `(scoresHash, curves name)` inside the Next server process. Job status files record per-chunk timing. All five feed the post-exec `performance:audit`. Storage: full-page WebP at three viewports on full crawls is the largest disk consumer, and the research measured 10–80 MB of viewport WebP per 500 states. `docs/runs/` records actual sizes, and runs stay under `/pantheon`.

**Documentation impact** (the `documentation` concern; every step):
- **`docs/decisions.md`**: D4 amended (lock resolution, only crawls lock, run queue); D7 (metric tree, curves store and pointer, read-time scoring); D8 (UI data access, packaging, fallback); D9 (viewports, crawl sets); D10 (frontier, modes, budgets, depth; amends D1 BFS); D11 (robots for every target; excluded/robots blocked edges; extends D3/D4).
- **`docs/graph-schema.md`**: v2, plus sibling artifacts (screens, `scores*.json`, `features.json`, `walkthroughs.json`, `suggestions.json`), checkpoint v2, and the overlay, queue and crawl-set formats. `State.depth` is redocumented as "min hops found so far" (grill V1).
- **New docs and updates**: `docs/measure.md` (leaf catalogue, tree, coverage, scores files); `docs/flows.md` (StateMatcher, joined flows, engines, suggester); `README.md` (every new subcommand); `docs/runs/` (flayr summaries); `.pHive/CONTEXT.md`, where "Leaf score" gains "selected at read time; `current` pointer".

**Security.** The new attack surface is a loopback HTTP app that serves screenshots and spawns the CLI. It is guarded by the Host check on every method (GET included), a same-origin JSON content type for writes, runs-root confinement in `screenshotPath`, and argument-array spawning with validated, length-bounded free text (flow names, priorities). The UI never writes tracked files. Screenshots now store pixels, so masks cover password fields and configured selectors, `runs/` is git-ignored, and `docs/runs/` never embeds screenshots; signed-in and third-party exposure is Epic 2's G2/G3 scope. Robots is a politeness and legal safety addition and fails closed on 5xx. All of this is under G1's `security:plan-audit`.

**Crawl safety** (the `crawl-safety` concern) applies to every story touching `src/crawler.ts`, `src/browser/collect.js`, `src/safety.ts`, interception or politeness: `screenshot-capture`, `collector-structure-facts`, `robots-txt-respect`, `excluded-route-edges`, `viewport-presets-crawl-sets`, `statematcher-flow-config` (live matching hook), `priority-frontier`, `depth-semantics-best-first`, `crawl-mode-full`, `crawl-mode-flows`, `target-overlay-cli` (re-read in the loop) and `flow-suggester`. These stories form one serialized chain (Part 6), so no two crawler edits run in parallel. Each carries the checklist and a fixture request-log test.

**Snapshot schema sync** (`snapshot-schema-sync`) applies to `schema-v2-contract`. It is the only story that changes `src/model.ts`, `SQL_SCHEMA` and `docs/graph-schema.md` together. Later stories **fill** fields; they don't add them.

---

## Part 4: File Change Manifest

```
CREATE (src):
  src/paths.ts                — ARIADNE_HOME / runs-root resolution, path confinement
  src/jobs.ts                 — jobs registry: JobStatus write, heartbeat, cancel sentinel (C9)
  src/crawl/robots.ts         — RFC 9309 (path+query), Crawl-delay, fail-closed
  src/crawl/breakpoints.ts, src/crawl/crawl-set.ts — bands; set runner with lockHeld, set.json (C10)
  src/crawl/frontier.ts, src/crawl/queue.ts — priority frontier (C8); queue, worker, LockHandle, rotation (C9)
  src/crawl/overlay.ts, src/crawl/walkthrough.ts — overlay read/write/hash (C6); flows mode (C7)
  src/measure/{index,scores,config,matcher}.ts — orchestration; C2 + staleness; C4 config + matches()
  src/measure/{curves,curves-store,tree}.ts — inverted log-normal (Apache-2.0); store + pointer; read-time tree (C3)
  src/measure/{graph,coverage,features,flows,suggest}.ts — traversable graph; coverage; C7; flows; C6
  src/measure/leaves/{registry,fold,items,groupings,levels,connectivity,path-cost}.ts
                              — LeafDef + registryVersion; the pinned fold rule; one file per family
  src/measure/engines/{types,klm,cogulator}.ts — C5; engine A; engine B (S1)
  src/read/{index,graph-json,sets,scores,artifacts,queue}.ts — C11; JSON-only readGraphJson (from
                                store.ts:20); summaries + sameRoute; read-time scores + quantiles +
                                cache; features/walkthroughs/suggestions/overlay; queue + jobs.
                                No node:sqlite anywhere under src/read.
  src/cli/{crawl,measure,queue,jobs,priorities,flows,breakpoints,ui,json}.ts — split from src/cli.ts

CREATE (ui/, after portunus/ui; route names final after G1):
  ui/{package.json,next.config.mjs,tsconfig.json,playwright.config.ts,proxy.ts}
  ui/lib/{host-guard,ariadne,use-job}.ts — write guard; CLI spawn; job polling (ui-scaffold-guards)
  ui/scripts/check-bind.mjs, ui/e2e/fixtures/bin/ariadne, ui/e2e/*.spec.ts
  ui/app/{layout,page}.tsx, ui/app/sets/[setId]/{page,features/page,flows/page,flows/[flowId]/page,
    suggestions/page}.tsx, ui/app/snapshots/[id]/{states/page,states/[stateId]/page,overview/page}.tsx,
    ui/app/progress/page.tsx, ui/app/targets/[target]/priorities/page.tsx, ui/app/graph/[id]/page.tsx (S3)
  ui/app/api/{screenshot/[snapshot]/[state],measure,queue,priorities,flows,jobs/[id]}/route.ts
  ui/app/components/{ScoreScale,MetricTree,ScreenshotOverlay,ViewportSwitcher,Badges,JobProgress,
    ColumnPicker}.tsx

CREATE (scripts, configs, tests, docs):
  scripts/env.sh; configs/flayr.measure.json (presets, empty flows; Epic 2 adds the 4 key flows)
  test/fixtures/pages/*.ts, test/fixtures/exemplar-site.ts, test/fixtures/curves/scoring-curves@0-test.json
  test/{host-rule,schema-v2,screenshot,read,measure,collector-facts,robots,excluded-edges,viewports,
    breakpoints,crawl-set,matcher,frontier,modes,queue,jobs,overlay,features,flows-mode,curves,tree,
    leaves-items,leaves-groupings,leaves-structure,coverage,flows,engine-a,suggest,flows-cli}.test.ts
  docs/measure.md, docs/flows.md, docs/runs/<date>-flayr-signed-out-{desktop,tablet,mobile}.md

MODIFY:
  src/lock.ts             — :8 resolution ARIADNE_LOCK → ARIADNE_HOME → ~
  src/model.ts            — SCHEMA_VERSION 2, full C1
  src/store.ts            — SQL_SCHEMA (:28) v2 columns; writeGraphSqlite (:113); readGraphJson (:20)
                            moves to src/read/graph-json.ts and is re-exported (same version rule)
  src/crawler.ts          — addState async/capture (:452, :285, :682); settle sleep (:377);
                            interceptor robots + ERR_BLOCKED_BY_CLIENT mapping (:239); candidateActions
                            keeps its contract (:90; excluded drop :111); explore() emits excluded/
                            robots blocked edges beside the risky loop (:592-599); post-action
                            page.url() robots check for soft navigation; checkpointSec;
                            frontier replaces queue (:146) and loop (:556); Checkpoint v2 (:19-23);
                            reach replay guard (:493); modes/budgets (:149, :177-178, :190);
                            suggester + walkthrough hooks; overlay re-read at checkpoint
  src/browser/collect.js  — required, landmarks, groupId, landmark/navLandmark, step markers
  src/config.ts           — screenshots object (:91-92, :158); DEFAULT_VIEWPORTS (:97-100);
                            respectRobots, robotsOptOutReason; frontier weights; mode defaults; validate()
  src/cli.ts              — dispatch to src/cli/*; lock moves into crawl-set runner (:45)
  src/summary.ts          — reads v2; labels depth as discovery depth
  package.json            — graphology, graphology-metrics, graphology-shortest-path; scripts
                            (measure, ui, test:ui); cytoscape/elkjs only in ui/package.json
  package-lock.json       — lockfile
  tsconfig.json           — exclude ui/ (own tsconfig)
  .gitignore              — ui/.next, ui/node_modules, ui/test-results, ui/playwright-report
  configs/flayr-signed-out.json — respectRobots / reasoned opt-out; screenshot masks
  test/fixtures/server.ts — 1a (screenshot-capture): tall page + password field; 1b: serves pages/*,
                            robots.txt variants, pushState route, request log
  test/helpers.ts         — rawControl/rawPage gain v2 fields
  test/store.test.ts      — v2 round-trip
  test/crawler.test.ts    — screenshots, frontier order, crawl-safety assertions
  test/lock.test.ts       — ARIADNE_HOME resolution
  test/config.test.ts     — viewports, screenshots shorthand, robots validation
  docs/decisions.md       — D4 amended, D7–D11
  docs/graph-schema.md    — v2 + sibling artifacts + checkpoint/overlay/queue/set formats
  docs/runs/README.md     — index of new run summaries
  README.md               — new subcommands, env.sh, UI

DELETE: none (src/summary.ts stays as the v2-reading summarizer)

UNCHANGED (but affected):
  src/signature.ts        — normalizeRoute (:22) / normalizeName (:40) reused by matcher + featureIdFor;
                            signature algorithm must not change (ratings and features key on it)
  src/safety.ts           — makeSafety (:36) still classifies every control; robots/excluded are
                            decided in crawler.ts, not here; verify no regression
  bin/ariadne.js          — shim; verify new subcommands route through it
  test/safety.test.ts, test/signature.test.ts — must still pass unchanged
  .pHive/CONTEXT.md       — terminology check (Leaf score wording)
  /pantheon/code/portunus/ui — reference only, never modified
```

---

## Part 5: Risk Registry

| # | Risk | Severity | Likelihood | Mitigation | Owner |
|---|---|---|---|---|---|
| 1 | v2 misses a field Epic 2 needs, forcing a v3 the plan forbids | high | med | Pin C1 shapes now, `rawPath` escape hatch for audit detail, half-day fixture check of axe/IBM output during `schema-v2-contract` | `schema-v2-contract` (1a) |
| 2 | Frontier replacement breaks determinism or resume equivalence | high | med | `seq` tie-break, BFS-equivalence test, resume-equals-uninterrupted test, frontier in checkpoint | `priority-frontier`, `depth-semantics-best-first` (2a) |
| 3 | Checkpoint rewrite (whole graph per state) makes endless crawls crawl-bound on I/O | high | med | `stats.checkpointSec` + `JobStatus.checkpointSec`; "frontier-only checkpoint" step pre-planned if cost shows | `crawl-mode-full` (2a); performance:audit |
| 4 | Screenshot timing vs boxes misaligned after moving the settle sleep | high | med | Capture after final collect, record `scrollX/Y`, sampled-box-in-image test, tall-page fixture | `screenshot-capture` (1a) |
| 5 | flayr robots.txt or 5xx fails closed and blocks the signed-out crawl | med | med | Own-target opt-out with recorded reason (§3b #7); robots status in `Snapshot.robots` | `flayr-signed-out-recrawl` (1c) |
| 6 | `src/read` `.ts` specifiers not traced into Next standalone build, or `node:sqlite` pulled into the bundle via `readGraphJson` in `src/store.ts` | med | med | JSON-only `src/read/graph-json.ts` (no `node:sqlite` under `src/read`, asserted by test); prod-build e2e; tracing config is new ground (portunus sets only `output: 'standalone'`); `packages/read` workspace fallback recorded in D8 | `read-lib-core` (1a), `ui-read-lib-bridge` (1d) |
| 7 | Goal-directed search misses flows whose labels don't match | high | med | Feature-scoped full-mode fallback; `not-found` always reported and shown | `crawl-mode-flows` (2c) |
| 8 | Partial crawls distort structural leaves | high | high | Coverage flags on every structural leaf; dead ends only on `complete`; complete-by-feature | `coverage-flags` (3b) |
| 9 | Raw-only rankings mislead (different units, no anchors) | med | high | Rank per leaf only; family/complexity read "not yet calibrated"; unit always shown | `ui-states-table` (3a) |
| 10 | Read-time scoring too slow for flayr-sized sets in tables | med | low | Parsed-scores cache by `(scoresHash, curves)`; performance:audit | `metric-tree-rollup` (3a) |
| 11 | Overlay re-read races with CLI writes | med | low | Atomic rename; hash compared at checkpoint; partial reads impossible | `target-overlay-cli` (2b) |
| 12 | Suggestion flood | med | med | Dedupe by id, rank, display cap; evidence capped at 5 | `flow-suggester` (4b) |
| 13 | Live feature approximation drifts from post-crawl inventory | med | med | One `featureIdFor()` for both; final `features.json` authoritative | `feature-inventory` (2c) |
| 14 | Queue worker runs two workers at once | med | low | `worker.lock` pid file; test two `queue run` invocations | `crawl-run-queue` (2a) |
| 15 | UI write path injection via free text | high | low | argv arrays, no shell, validated length-bounded args, same-origin JSON; G1 audit | `ui-scaffold-guards` (1d) |
| 16 | Screenshots of masked fields leak through (mask misses) | med | low | Password always masked; config masks; e2e check on fixture password field | `screenshot-capture` (1a) |
| 17 | Breakpoint detection fails on real cross-origin sheets | low | high | `matchMedia` probes; `auto` is an assist; droppable story | `breakpoints-auto` (1c) |
| 18 | KLM/Fitts constants read as real seconds | low | med | "Relative" labelling; operator breakdown visible | `ui-flows` (4a) |
| 19 | Cogulator can't run headless under tsx | low | med | 2-day timebox, spike report, drop UI story | `cogulator-engine-b-spike` (S1) |
| 20 | Graph render slow at ~1.1k edges | low | med | elkjs in a worker, focus+neighbourhood, filters | `ui-graph-view` (S3) |
| 21 | Epic 1 calendar slips Epic 2's calibration start (5 chunks) | med | med | Queue + flayr full chunks in 2a, early; chunks run while 2b–4b are built | `flayr-signed-out-full-chunks` (2a) |
| 22 | `acquireLock` is not re-entrant: a set runner or crawl that re-acquires inside the worker throws `LockError` on its own pid | high | med | Single lock owner: worker passes a `LockHandle` (`lockHeld`); runner skips acquiring; test asserts no second `acquireLock` call | `crawl-run-queue` (2a), `viewport-presets-crawl-sets` (1c) |
| 23 | Soft navigation (`pushState`, Next.js client routing) reaches a robots-disallowed URL without a navigation request | high | med | Post-action `page.url()` robots check; discard state; `robots` edge; fixture pushState route | `robots-txt-respect` (1b) |
| 24 | Playwright 1.64.1 API unverified locally (no `node_modules`): WebP, `scale`, `animations`, `isNavigationRequest` | med | low | First task of `host-rule-env`: install under `env.sh` and verify; PNG-only fallback decided before 1a's capture story | `host-rule-env` (1a) |
| 25 | Parallel stories editing `src/crawler.ts` collide or weaken a crawl-safety guarantee | med | med | Serialized crawler chain (Part 6); each link carries the crawl-safety checklist | every crawler story |
| 26 | "Relative" quantile colour is read as a complexity score before calibration | med | med | Distinct palette, "relative" label and legend (G1 brief); score palette only for calibrated cells | `ui-states-table` (3a) |
| 27 | Suggestion ids or flow ids drift, orphaning overlay status or ratings | med | low | Ids hash `to` + route prefix (never `navLandmark`/feature id); accepted flows `sugg-<shortid>`, renamable only while unrated | `flow-suggester`, `flows-accept-cli` (4b) |

**Detailed mitigation: R1 (no v3).** The hard constraint is that Epic 2 must fill `styles`, `contrastSamples` and `audits` without touching the schema. The most likely break is an engine output shape we didn't anticipate, such as IBM's rule ids or axe's `incomplete` bucket. So during `schema-v2-contract` the story runs axe and IBM once against a fixture page in a throwaway test, checks that both outputs map to `AuditEngineResult` with nothing important lost, and records the mapping in `docs/graph-schema.md`. Engine-specific detail goes to the sibling file referenced by `rawPath`, which is not schema. Epic 2's planners review C1 at their own planning gate before writing stories. If they still find a gap, the fix is a nullable **additive** field documented as v2 (readers ignore unknown fields only inside `rawPath` files, never in `graph.json`), and that needs a founder decision. It's not a quiet bump.

**Detailed mitigation: R2 (determinism).** Determinism has three enemies: wall-clock-dependent ordering, hash-map iteration order, and the overlay changing mid-crawl. The frontier orders only by `(priority desc, seq asc)`. `seq` is a counter persisted in the checkpoint. Weights come from the resolved config plus an overlay snapshot whose hash is recorded, so two runs with the same config and overlay hash must produce the same order, and the test asserts state order equality on the fixture. BFS equivalence (`bounded` with no priorities) is a regression test against the current FIFO, which keeps 2a from silently changing every existing crawl. Resume equivalence runs one crawl uninterrupted and one forced into three chunks, then compares graphs minus timestamps.

**Detailed mitigation: R3 (checkpoint cost).** Today `checkpoint()` serializes the whole graph after every explored state (`loop()`, `src/crawler.ts:556`). On a never-ending flayr crawl with thousands of states, that's quadratic I/O. We don't optimise up front, because the fixture can't show the cost. Instead `stats.checkpointSec` and `JobStatus.checkpointSec` record checkpoint seconds, and the first flayr full chunks in `flayr-signed-out-full-chunks` decide. If checkpoint time exceeds about 10% of chunk time, the pre-planned "frontier-only checkpoint" step (vertical §6) is inserted: the graph is written at chunk boundaries and the frontier delta per state. The resume-equivalence test guards it.

**Detailed mitigation: R4 (screenshot alignment).** Boxes are page coordinates (`docs/graph-schema.md`), and a full-page screenshot is also in page coordinates, so alignment holds as long as the shot follows the final collect with no layout change in between. Moving the politeness sleep out of `settle()` removes the 1 s gap (grill H2). `animations: 'disabled'` freezes carousels. The test samples five control boxes per fixture state and asserts that each lies inside the image, and that the pixel at the box centre differs from the page background on a planted high-contrast button.

**Detailed mitigation: R7 (flows mode misses).** Matching is term overlap, so a flow whose `to` says "Publish" but whose path goes through "Compose" can starve. The fallback expands the goal's feature in full-mode order once the goal heuristic plateaus (no improvement in N expansions). A flow not reached when the budget ends is written `not-found` with `statesExplored`, and the Features view shows it. The failure is visible, never silent. Epic 2's signed-in run is where this really gets tested, and `--flows-first` keeps mapping afterwards, so a missed walkthrough is often found by the full phase anyway.

**Detailed mitigation: R8 (partial crawls).** The flayr runs so far explored 37 of 104 states on desktop (grill H1). Coverage is computed per state from `explored` and `actionsCapped`. Every structural leaf carries it, and dead ends count only on `complete` states. The States table shows a coverage badge, and the App overview reports completeness by feature. Full mode with priorities exists precisely to finish important areas first. Epic 2's calibration exit rule then decides when the data is good enough.

**Detailed mitigation: R15 (UI write injection).** Every write goes `fetch` → API route → `host-guard` (same origin, JSON content type, loopback Host) → schema validation → `spawn('ariadne', [...args])` with no shell. Free text is one argument, length-bounded, with control characters rejected. The CLI validates again, because it is the trust boundary for both UI and humans. G1's security review signs off each write path before 1d, and e2e covers a cross-origin POST (403) for each.

**Detailed mitigation: R22 (lock re-entrancy).** `acquireLock` opens the lock file with `wx`. On `EEXIST` it throws whenever the holder's pid is alive, and the worker's own pid always is. Any second acquisition inside the worker process therefore fails, and the error looks like "another crawl is running". The fix is structural: exactly one call site acquires per unit of work. The worker acquires once per cycle and hands the `LockHandle` to `runCrawlSet({ lockHeld })`, which skips acquisition. The CLI `crawl` path, with no handle, acquires inside the runner. A test wraps `acquireLock` with a counter and asserts exactly one call per worker cycle and one per CLI crawl. A second test runs a worker cycle while a manual `ariadne crawl` waits, and checks that the manual crawl gets `lock-held` rather than corrupting the run. Making `acquireLock` re-entrant is rejected: it would hide double-acquisition bugs instead of preventing them.

**Detailed mitigation: R23 (soft-navigation robots bypass).** The interceptor only sees requests. A Next.js app (flayr is one) changes routes with `pushState` and fetches data with non-navigation requests, so a disallowed route can render with no navigation request to abort. After every performed action the crawler compares `page.url()` against the robots rules (path + query). On a disallowed URL it records a `robots` blocked edge from the source state, skips collect and screenshot, and calls `reach()` to return to the source state. The data requests the soft navigation made were GETs (mutating requests are aborted as always). They are the residual exposure, and we accept it because robots governs crawling, not rendering. The fixture's `pushState` route proves no state is recorded, and its request log shows which requests did fire, so the residual is measured, not assumed.

---

## Part 6: Dependency Map

Story-level dependencies for Epic 1, per `hive/references/planning-format-contract.md §3`. Node ids are the story ids, and each Part 2 phase header lists its step's stories. `A --> B` means B depends on A.

```mermaid
graph TD
accTitle: Dependency Map
accDescr: Story-level dependencies for Epic 1 ui-complexity-scoring; an arrow from A to B means B depends on A. ui-design-pass is gate G1 and blocks the UI scaffold. Stretch S1 and S3 hang off 4a and 3b.
  host-rule-env --> schema-v2-contract
  schema-v2-contract --> screenshot-capture & read-lib-core & fixture-app-v2
  read-lib-core --> measure-skeleton & ui-scaffold-guards & ui-read-lib-bridge & feature-inventory & metric-tree-rollup
  fixture-app-v2 --> collector-structure-facts & robots-txt-respect & excluded-route-edges & breakpoints-auto & leaves-items
  %% crawler.ts serialization chain (crawl-safety): one crawler-editing story at a time
  screenshot-capture --> collector-structure-facts
  collector-structure-facts --> robots-txt-respect
  robots-txt-respect --> excluded-route-edges
  excluded-route-edges --> viewport-presets-crawl-sets
  viewport-presets-crawl-sets --> statematcher-flow-config
  statematcher-flow-config --> priority-frontier
  crawl-mode-full --> crawl-mode-flows
  crawl-mode-flows --> target-overlay-cli
  target-overlay-cli --> flow-suggester
  %% end of chain
  screenshot-capture --> viewport-presets-crawl-sets & ui-state-detail
  viewport-presets-crawl-sets --> breakpoints-auto & measure-crawl-set-input & flayr-signed-out-recrawl & ui-viewport-switcher & crawl-run-queue
  measure-skeleton --> measure-crawl-set-input & curves-lognormal & coverage-flags
  collector-structure-facts --> flayr-signed-out-recrawl & feature-inventory & leaves-groupings & leaves-items & flow-suggester
  robots-txt-respect --> flayr-signed-out-recrawl
  excluded-route-edges --> flayr-signed-out-recrawl & leaves-levels-connectivity
  ui-design-pass{{"ui-design-pass (G1)"}} --> ui-scaffold-guards
  ui-scaffold-guards --> ui-read-lib-bridge
  ui-read-lib-bridge --> ui-crawl-sets-list & ui-graph-view
  measure-crawl-set-input --> ui-crawl-sets-list
  ui-crawl-sets-list --> ui-state-detail & ui-priorities-editor & ui-crawl-progress & ui-features-view & ui-states-table & ui-app-overview
  ui-state-detail --> ui-viewport-switcher & ui-metric-tree-panel
  statematcher-flow-config --> priority-frontier & flows-resolve & flow-suggester
  priority-frontier --> depth-semantics-best-first & target-overlay-cli
  depth-semantics-best-first --> crawl-mode-full & crawl-mode-flows
  crawl-mode-full --> crawl-run-queue
  crawl-run-queue --> flayr-signed-out-full-chunks & ui-crawl-progress
  flayr-signed-out-recrawl --> flayr-signed-out-full-chunks
  target-overlay-cli --> ui-priorities-editor & flows-accept-cli
  feature-inventory --> crawl-mode-flows & ui-features-view & coverage-flags & flow-suggester
  crawl-mode-flows --> ui-features-view
  curves-lognormal --> metric-tree-rollup
  metric-tree-rollup --> leaves-items & leaves-groupings & ui-states-table & leaves-levels-connectivity & ui-metric-tree-panel & ui-graph-color-filter
  ui-states-table --> ui-measure-action & ui-viewport-compare & ui-flows
  ui-viewport-switcher --> ui-viewport-compare
  coverage-flags --> leaves-levels-connectivity & ui-app-overview
  leaves-levels-connectivity --> flows-resolve & flow-suggester & ui-graph-view & ui-app-overview
  flows-resolve --> path-cost-engine-a
  leaves-items --> path-cost-engine-a
  path-cost-engine-a --> path-selection-leaves & cogulator-engine-b-spike
  path-selection-leaves --> ui-flows
  flow-suggester --> flows-accept-cli
  flows-accept-cli --> ui-suggestions-panel
  ui-features-view --> ui-suggestions-panel
  cogulator-engine-b-spike --> ui-engine-ab
  ui-flows --> ui-engine-ab
  ui-graph-view --> ui-graph-color-filter
```

**Crawler serialization.** Every story that edits `src/crawler.ts` (or `collect.js`) sits on one chain, so no two crawler edits run in parallel, and each link re-runs the crawl-safety fixture suite on top of the last: `screenshot-capture → collector-structure-facts → robots-txt-respect → excluded-route-edges → viewport-presets-crawl-sets → statematcher-flow-config → priority-frontier → depth-semantics-best-first → crawl-mode-full → crawl-mode-flows → target-overlay-cli → flow-suggester`. As a result 2a follows 1c, and 2b's `target-overlay-cli` follows 2c's `crawl-mode-flows`. Non-crawler stories (read lib, measure leaves, UI) run alongside the chain. `coverage-flags` now comes **before** `leaves-levels-connectivity`: it reads only `explored` and `actionsCapped`.

**Critical path:** the crawler chain plus its tail, `host-rule-env → schema-v2-contract → screenshot-capture → [crawler chain] → flow-suggester → flows-accept-cli → ui-suggestions-panel`. That is about 24 days of story effort, longer than the measure path (`read-lib-core → measure-skeleton → curves-lognormal → metric-tree-rollup → leaves-items / leaves-levels-connectivity → flows-resolve → path-cost-engine-a → path-selection-leaves → ui-flows`, about 15 days). Serialization costs calendar time, and we accept that to keep crawl-safety guarantees. The **wall-clock** critical path is flayr: `viewport-presets-crawl-sets → flayr-signed-out-recrawl`, then `crawl-mode-full → crawl-run-queue → flayr-signed-out-full-chunks`, running on dragon in parallel with everything after 2a.

**External dependencies:**
- **Library** `playwright@1.64.1`: WebP screenshots (lossless at quality 100), `scale: 'css'`, `animations: 'disabled'`, `req.isNavigationRequest()`. Pinned in `package.json`, but not installed locally (no `node_modules`). The first task of `host-rule-env` verifies it.
- **Library** `graphology`, `graphology-metrics`, `graphology-shortest-path` (MIT): traversable graph, betweenness, shortest paths. Versions: [data not provided: exact versions to pin at story time].
- **Library** `next` 16.x (portunus pins 16.3.0), `react` 19, `@playwright/test`, `@axe-core/playwright` (UI e2e scans only in Epic 1).
- **Library** Lighthouse `shared/statistics.js` `getLogNormalScore`: ported source (Apache-2.0), not a dependency.
- **Library** Cogulator (git dependency, not on npm; S1 only); `cytoscape` + `elkjs` (S3 only).
- **Service** flayr.social (signed-out): the target for the 1c re-crawl and the 2a chunks. If it's down, chunks fail and stay queued; nothing else blocks.
- **Host** dragon: queue worker, load limits (`maxLoadAvg` 30), `/pantheon` storage.

**Blocking questions:** Part 8's open decisions. Decisions 1 and 2 block `metric-tree-rollup` (3a). Decision 3 blocks the epic's acceptance criteria. Decision 7 is signed off with 1a, because its single-lock-owner rule shapes the 1c set runner. No other decision blocks 1a–1c.

---

## Part 7: Elicitation: Stress-Testing the Plan

### Why won't this work?

**F1: the schema v2 contract turns out to be wrong for Epic 2.**
*Failure:* Epic 2 starts accessibility or consistency work and finds that `StateAudits` or `StyleSample` can't hold what an engine produces, or that a needed field (say, per-viewport audit toggles or an audit config hash) is missing. *Trigger:* we pin shapes for data we won't produce for weeks, from engines we haven't run against our fixture. *Impact:* either a v3 (which the founder forbade for this programme, §3b #1) or an ugly overload of an existing field, with every reader of v2 at risk. *Signal:* the half-day axe/IBM mapping check inside `schema-v2-contract` fails to map cleanly, or Epic 2's planning gate flags a gap. *Our answer:* we run the engines once, in a throwaway test, before freezing v2. That costs half a day in 1a and is cheap insurance. The `rawPath` sibling file absorbs engine-specific detail, so `StateAudits` only has to hold what the Accessibility family scores (counts by impact and rule, with boxes). That is a small and well-understood shape. Style samples are counts of computed values, which every consistency metric in the research reduces to. We think the residual risk is a missing *meta* field, not a wrong shape, and Epic 2 can record that as a sibling artifact rather than a schema change.

**F2: the endless crawl turns out to be I/O-bound, or never covers what matters.**
*Failure:* `--mode full` on flayr spends most of each chunk rewriting `checkpoint.json`, or it wanders into low-value subtrees (carousel variants, help-centre pages) so coverage of the product's real features stalls. *Trigger:* the whole-graph checkpoint after every state (`src/crawler.ts:556`), plus a novelty bonus that rewards new route templates even when they are content pages. *Impact:* calibration (Epic 2) waits longer than planned for 5 completed chunks, and structural leaves stay `partial`. *Signal:* `stats.checkpointSec` and `JobStatus.checkpointSec` grow per chunk; coverage by feature in the progress view flattens while state count grows. *Our answer:* both signals are visible within the first two flayr chunks, which run early (2a) while we build 2b–4b. The checkpoint fix is pre-designed (frontier-only writes between chunk boundaries) and slots in as its own step. Wandering is what user priorities are for: the founder can down-weight `/help` or up-weight features in the overlay without restarting, and the next checkpoint re-scores the frontier. We've deliberately not tuned the frontier weights blind; their defaults live in config so a re-weight is a config change, not a code change.

**F3: the UI can't consume `src/read` in a standalone build.**
*Failure:* Next.js 16's standalone output doesn't trace `../src/read/*.ts` with `.ts` import specifiers, so the production build fails or ships without the read library. *Trigger:* Ariadne is a no-build tsx project, and Next's file tracing and Turbopack root handling for out-of-tree TypeScript are less travelled paths. *Impact:* 1d stalls, and with it every UI view. *Signal:* `ui-read-lib-bridge`'s prod-build e2e fails on the first try; that is a one-day story, so we know inside 1d. *Our answer:* the fallback is defined and boring. A `packages/read` npm workspace compiled by `tsc` is the standard Next pattern, recorded in D8. It costs about a day and changes no contract, because C11 is the API either way. We keep the e2e on a prod build, never dev, specifically so this can't pass by accident.

**F4: raw-only rankings disappoint at the founder review.**
*Failure:* the founder opens the States table on flayr and finds it unhelpful, because raw leaves in different units can't be combined, and every family column reads "not yet calibrated". *Trigger:* the epic split put calibration in Epic 2, but the original "done" bar (design §1) imagined rankings by family and complexity. *Impact:* Epic 1 looks unfinished even when every story is done, and the pressure turns into hand-seeding anchors, which the founder rejected (§3b #2). *Signal:* the G1 design review or the first 3a demo. *Our answer:* we make Epic 1's done bar explicit (Decision 3): ranking by any single leaf, per viewport and scope, with drill-down, coverage and flows. Composite ranking is Epic 2's first deliverable. The read-time contract means the moment Epic 2 accepts `scoring-curves@1`, every Epic 1 view lights up without re-measuring. The test-only curves file lets the G1 design and the e2e show what calibrated columns will look like, so the founder reviews the real layout now.

**F5: robots.txt or the interceptor changes break the flayr baseline.**
*Failure:* flayr.social's robots.txt disallows paths we previously crawled, or returns 5xx so everything is disallowed (fail closed). Separately, the interceptor's navigation check aborts something it shouldn't, or, in the other direction, a Next.js soft navigation reaches a disallowed route with no navigation request at all. *Trigger:* robots is new for every target (§3b #7), and interception is the crawl's single choke point (`src/crawler.ts:239`). *Impact:* 1c's re-crawl is thinner than the 2026-11-17 runs, or empty, and the comparison with old summaries is meaningless. *Signal:* `Snapshot.robots` status and `disallowedHits` in the first fixture and flayr runs; state counts against the old run summaries (104 desktop, 113 phone). *Our answer:* flayr is our own target, so a reasoned opt-out is allowed and recorded in the snapshot. The fixture covers JS navigation and a `pushState` soft navigation into a disallowed path (the post-action `page.url()` check, R23). It also asserts that sub-resources are untouched and that `ERR_BLOCKED_BY_CLIENT` becomes a `robots` edge rather than an `actionsFailed`, so robots blocks don't masquerade as broken actions. We compare 1c's state counts with the 11-17 runs in the run summary, so a big drop gets investigated, not accepted.

### What assumptions are we making?

- **VERIFIED.** No v1 snapshots exist on disk, so the v2 break costs nothing. *Source:* research brief §4 ("`runs/` is absent").
- **ASSUMED (checked first in 1a).** Playwright 1.64.1 supports WebP at quality 100 (lossless), `scale: 'css'`, `animations: 'disabled'` and `isNavigationRequest()`. The grill checked the type definitions, but the repo has no `node_modules`, so nothing has run locally. The first task of `host-rule-env` installs and verifies it. If WebP fails, screenshots go PNG-only, with the storage cost noted.
- **VERIFIED.** `acquireLock` is not re-entrant: `wx` open plus a live-pid check throws on its own pid. *Source:* `src/lock.ts`. This is why C9 has a single lock owner.
- **VERIFIED.** portunus's `next.config.mjs` sets only `output: "standalone"`. *Source:* `/pantheon/code/portunus/ui/next.config.mjs`. Our tracing config is therefore new ground.
- **VERIFIED.** `addState()` is the single state-recording point, with two call sites, and is synchronous. *Source:* `src/crawler.ts:452`, `:285`, `:682`.
- **VERIFIED.** The CLI takes the lock inside `crawl`. *Source:* `src/cli.ts:45`. This is why the queue runs chunks in process.
- **VERIFIED.** Today's frontier is a FIFO `string[]`, and the checkpoint is `{graph, queue, sigParts}`. *Source:* `src/crawler.ts:146` and `:19-23`.
- **VERIFIED.** Portunus's UI pattern (Next 16.3.0, `proxy.ts`, `lib/host-guard.ts`, `scripts/check-bind.mjs`, stub-CLI e2e) is directly reusable. *Source:* `/pantheon/code/portunus/ui` file listing.
- **ASSUMED.** Full-page WebP at three viewports fits comfortably under `/pantheon` for flayr full crawls. The research measured 10–80 MB of viewport WebP per 500 states, but full-page shots are larger and full mode is unbounded. We're comfortable because the run summaries record sizes and storage on `/pantheon` isn't the constrained root disk.
- **ASSUMED.** graphology's betweenness is fast enough to recompute every N states on flayr-sized graphs (about 500 nodes). It is O(VE), which is milliseconds at that size. performance:audit confirms it.
- **ASSUMED.** flayr's nav landmarks are well enough marked for `featureIdFor()` to produce meaningful features. If they aren't, features degrade to route prefixes, which is still useful.
- **ASSUMED.** Geometric clustering of control boxes produces stable "groups" across viewports. It's a single leaf; if it proves noisy, it can be marked informational.
- **RISKY.** Read-time scoring stays cheap enough for interactive tables on 3-viewport flayr sets. If it doesn't, we'd cache scored results per `(scoresHash, curves)` on disk under `ARIADNE_HOME`, which slightly bends "raw only" (the cache is derived and disposable, so the principle holds).
- **RISKY.** The Next standalone build traces `src/read` (F3). If it doesn't, we add a `packages/read` workspace, about a day, and D8 changes.
- **RISKY.** flayr signed-out will reach 5 completed full-mode chunks in a reasonable wall-clock time. If chunks are slow (load pauses on dragon, a 1000 ms politeness delay), Epic 2's calibration start slides. The schedule changes; the plan doesn't.
- **RISKY.** One Items leaf list serves all viewports. Mobile hamburger menus hide navigation behind one control, so `items.navigation` at mobile fold differs in kind from desktop. That's acceptable because curves are keyed per viewport class, but it means cross-viewport raw comparisons need care in the UI. We label them "same route".

### What's the simplest version?

**Must have.** 1a in full: it is the contract spine, and everything else reads it. 1b's robots and blocked edges: they are a safety and politeness obligation and change graph semantics, so doing them later means re-crawling. 1c presets and crawl sets: viewports are core to the north star. G1 + 1d: every Pantheon god ships a UI. 2a frontier, full mode and queue: without them flayr can never be crawled to completion, and Epic 2 can't start. 3a and 3b: they deliver the read-time tree contract plus four families, the core of "measure". 4a: flows are the half of the north star that nothing else on the market covers.

**Should have.** 2b overlay and priorities give big value for steering endless crawls at about 4 days; without them, re-weighting means editing a tracked config and restarting. 2c features and flows mode power Epic 2's ratings and the not-found reporting; features could be derived post-hoc without flows mode, but the founder asked for goal-directed walkthroughs. 4b suggestions: the founder asked for them (rev 4), and they are the riskiest story for their value in Epic 1, because they need both flood control and dedupe to be useful.

**Could cut.** S1 (Cogulator) and S3 (graph view), both stretch with no dependents. `breakpoints-auto`: explicit viewports always work. `ui-viewport-compare`: side-by-side is nice, and the switcher covers the basic need. `scores.sqlite`: no Epic 1 consumer; we keep it because D2 sets the precedent and the cost is small, but it could wait. The `--flows-first` combination: users can queue `flows` then `full` as two jobs. The serialized crawler chain could be relaxed for `collector-structure-facts` (mostly `collect.js`) if calendar pressure demands, at the cost of a merge-and-retest step.

### What will we wish we had thought of?

- **Screenshot retention.** Two weeks in, endless flayr crawls at three viewports will have produced many gigabytes of full-page WebP, mostly near-duplicate frames of the same states across chunks. We are knowingly deferring a retention policy (keep latest per state signature; prune superseded sets) because we don't yet know which snapshots Epic 2's calibration needs. The decision is cheap later because screenshots are referenced by relative path from `State.screenshot`.
- **Signature churn orphaning everything keyed on state ids.** Ratings (Epic 2), suggestions' evidence and same-route indexes all key on signatures, and a copy change on flayr re-signs a state. Features and flows key on stable ids for this reason, and Epic 2 has the route + title fallback. We'll probably want a cross-snapshot "state lineage" index; we're not building it now because Diff (a later epic) needs it more.
- **A cross-set scores index.** Epic 2's `curves derive` reads every member `scores.json` across many sets. Epic 1 ships per-member files only. We expect Epic 2 to want a combined index (one SQLite of raw leaves across sets). That's deferred because it's derivable from the files we ship, and building it now would guess at Epic 2's query shapes.
- **The `current` pointer per target vs global.** We pin one global pointer. If flayr and a Pantheon UI later want different accepted curves, that's a schema change to `current.json`. We think global is right (curves are about "good design", not one app), but it's a known edge.
- **Queue job priority.** The queue is FIFO. When Epic 2 enqueues a 30-site exemplar batch behind a never-ending flayr job, someone will want to reorder. `repeat.until: 'frontier-empty'` jobs should probably yield after each chunk. We pin that a repeating job starts a new status cycle at the **tail** after each chunk (C9), which gives round-robin fairness for free. Explicit job priorities are still missing.
- **The UI on a phone.** We test the UI at desktop only. The founder may open it from a tablet on the LAN, but it's loopback-only by design, so this is safely deferred to the distribution epic.

### Where are we over-engineering?

- **A jobs registry plus a queue handler registry.** Epic 1 has two job kinds (`measure`, `crawl-set-chunk`) and one queue handler. We keep the registry because the UI needs one polling surface for every long action, and Epic 2 adds three kinds (exemplar batch, derive, accept) with different semantics. Retrofitting would change the status format the UI already reads. We dropped `signed-in-chunk` from the horizontal plan as redundant. The cancel sentinel and the heartbeat look heavy, but without them a crashed job leaves the UI spinning forever.
- **`PathCostEngine` as an interface with one engine.** Engine B is stretch and may be dropped. We keep the interface because the north star explicitly asks for A/B of implementations, and the cost is one `types.ts`. If S1 is dropped, the interface still documents what engine A returns.
- **Curves selection UI before any curves exist.** In Epic 1 the selector only ever offers "none (uncalibrated)" and the test file in e2e. It's cheap, and it keeps Epic 2 from redesigning the States table, but a story writer could reasonably stub it as a read-only label until Epic 2. We'd accept that.
- **`scores.sqlite` mirror.** No consumer in Epic 1 (see above). Honest answer: it's precedent-following, and it's the first thing to cut.
- **`overlayHash` re-scoring at every checkpoint.** It could be once per chunk. Per checkpoint is what the founder asked for ("a running crawl re-reads accepted flows and priorities at each checkpoint"), and hashing a small JSON is free, so we keep it.
- **Suggestion ids hashed from canonical matchers.** It looks heavy, but without stable ids, cross-viewport dedupe and overlay status keyed by id don't work. Not over-engineering.
- **Configurable frontier weights.** Not requested. We keep them in config (not constants) because Ariadne's convention is "target-specific values in config, never in code", and tuning will happen on flayr.

---

## Part 8: Decision Points for Sign-Off

### (a) Decisions already locked: affirm as a group

These were settled at the design gate, in §3b, or at the H/V gate, or are standing policy. They are listed so the sign-off is explicit, not to re-ask them: the two-epic split and its step allocation; continuous calibration (raw-only `scores.json`, read-time scoring, selectable curves, a `current` pointer); derived anchors only, no hand-seeding; one schema bump to v2 carrying the full §3b #1 list, nullable, with no v3; only crawls take the lock, and a run queue serializes long runs; the uncommitted overlay, with `flows export` as the only path into tracked config; the UI never writes tracked files and writes only through the CLI; robots.txt for every target, with a reasoned opt-out for our own targets; robots-disallowed and excluded links recorded as blocked edges; the crawler as the single writer of `suggestions.json`; the D10 modes, budgets and depth semantics; one G1 `/design` pass covering both epics' views; `next.config` tracing with a `packages/read` fallback; default theme only, no weights; Cogulator and the graph view as droppable stretch; fail-closed safety (D3) and politeness (D4) unchanged.

### (b) Open decisions

1. ★ **[APPROACH] Where curves versions and the `current` pointer live.** Default: `ARIADNE_HOME/curves/` holds `scoring-curves@N.json` and `current.json`. Epic 2's `ariadne curves export` copies accepted versions into the repo's `curves/` for committing, and the read lib resolves `ARIADNE_HOME` first, then `curves/`, refusing two different files with the same name. Why: §3b #8 forbids the UI from writing tracked files, but Epic 2's calibration review triggers derive and accept from the UI; this mirrors the overlay + `flows export` pattern. Override: keep curves and the pointer only in the committed `curves/` directory, with derive and accept CLI-only (run by a person) and no UI actions.
   → Affirm / Change direction
2. ★ **[APPROACH] How partial roll-ups behave.** Default: a family is `null` (with a reason) if any applicable leaf **failed**. A leaf with **no anchor** in the selected version, such as one registered after that version was derived, is **excluded** from its family and shown `uncalibrated`; it doesn't null the family. A family with no calibrated leaves is `null` (`uncalibrated`). Complexity is the mean of the families that do have a score, with the left-out families listed and shown as "k of n families". Why: this keeps the design's "failing leaf → null family" rule, but registering a new leaf (Epic 2 adds many) must not blank every existing family until the next curves version, and a late family (Visual, uncalibrated until `@2`, §3b #3) has to coexist with calibrated ones. Override: a missing anchor also nulls the family, and complexity is `null` until every family scores.
   → Affirm / Change direction
3. ★ **[SCOPE] Epic 1's done bar, now that calibration is Epic 2's.** Default: on the fixture and on flayr signed-out at three viewports, every state, flow and feature is ranked by any **raw leaf** per viewport and scope, drills to its inputs, and carries coverage. Family and complexity columns read "not yet calibrated", and read-time scoring is proven with the test curves file. The founder reviews raw rankings, not composite scores. Why: design §1's "done" predates the split. Override: Epic 1 also ships a provisional `scoring-curves@0` derived from flayr alone, labelled provisional (this conflicts with the §3b #6 caveat and the exemplar rule).
   → Affirm / Adjust scope
4. **[TRADE-OFF] When gate G1 must clear.** Resolved upstream: the planner's post-gate notes set G1 to clear before **1d** (the UI shell), and this outline follows that. Kept here only so the numbering stays stable. Nothing to decide.
   → Affirm
5. **[APPROACH] The scope of graph and flow leaves.** Default: Levels, Connectivity, Path cost and app leaves carry scope `whole`, which joins both the fold and page roll-ups. Only per-state DOM leaves (Items, Groupings) have separate fold and page values. Why: "levels above the fold" has no meaning. Override: compute fold variants where one exists, such as out-degree over above-the-fold controls only.
   → Affirm / Adjust
6. **[APPROACH] Stable ids for things Epic 2 rates.** Default: config flows have a required, unique `id` slug that is never reused once rated. Auto flows are `auto:<stateId>`. Accepted suggestions become `sugg-<shortid>`, renamable only while unrated. Features use `featureIdFor(routePrefix, navLabel)`. Why: ratings key on these, and a rename must not orphan ratings. Override: derive flow ids from the display name.
   → Affirm / Adjust
7. **[APPROACH] The run-queue worker model. Sign off with 1a.** Default: one worker (`ariadne queue run --watch`), started by hand on dragon. Each cycle, the worker acquires the lock **once** and passes the `LockHandle` to the set runner, which skips acquiring (`acquireLock` is not re-entrant, R22). A cycle advances one crawl-set member by one chunk, rotating members. A repeating job then starts a new status cycle at the tail (round-robin). The `QueueJob` file never changes. A scheduled start (timer) waits for Epic 2's exemplar batch. Why: `crawl` takes the lock itself today (`src/cli.ts:45`), the single-owner rule shapes the 1c set runner, and a hand-started worker is enough for one machine. Override: the worker spawns `ariadne crawl` children, which requires a lock-handoff flag, and starts from a scheduled task now.
   → Affirm / Reconsider
8. **[RISK ACCEPTANCE] How many flayr chunks Epic 1 owes Epic 2.** Default: `flayr-signed-out-full-chunks` is done when the queue runs flayr full-mode chunks unattended and **5 completed chunks** exist (or the frontier is empty), which is exactly Epic 2's calibration entry condition. A chunk is one member session, so "5 completed" means `CheckpointV2.chunk.completed ≥ 5` on **every** viewport member (the minimum across members), or that member's frontier is empty. Why: it turns the hand-off into a checkable fact. Override: done after the first unattended chunk, with the remaining chunks counted as Epic 2's wall-clock.
   → Accept / Require mitigation

**Net:** affirm the locked group, accept the defaults on 4–8 (7 at the 1a sign-off), and weigh in on the ★ items 1, 2 and 3.

---

## Part 9: Multi-Epic Coordination

### Cross-epic dependency table

| This epic | Depends on / feeds | Dependency type | Blocking? |
|---|---|---|---|
| `ui-complexity-scoring` | → `ariadne-calibration` | Schema v2 (all fields, incl. nullable `styles`, `contrastSamples`, `audits`, `exemplar`, `robots`, `stats.auditSec/styleSec`) | yes: 5a, 5b, 6a write into it |
| `ui-complexity-scoring` | → `ariadne-calibration` | `scores.json` raw-only + leaf registry + `app` block | yes: new families and calibration read it |
| `ui-complexity-scoring` | → `ariadne-calibration` | Curves store, `CurvesFile`/`Anchor`, `current` pointer, `scoreSubject()` | yes: 6b derive/diff/accept |
| `ui-complexity-scoring` | → `ariadne-calibration` | Run queue, `JobHandler` registry, `LockHandle`, jobs registry | yes: 6a exemplar batch, 6b derive/accept jobs, 7 signed-in chunks |
| `ui-complexity-scoring` | → `ariadne-calibration` | Overlay, `flows accept/export` | yes: 7 accepts suggestions on signed-in flayr |
| `ui-complexity-scoring` | → `ariadne-calibration` | Feature ids, flow ids, state signatures + route/title | yes: 6c ratings key on them |
| `ui-complexity-scoring` | → `ariadne-calibration` | Robots + blocked edges + `respectRobots` | yes: 6a third-party profile builds on it |
| `ui-complexity-scoring` | → `ariadne-calibration` | flayr signed-out full chunks (5 completed) | yes: calibration crawl start |
| `ui-complexity-scoring` | → `ariadne-calibration` | G1 designs for Epic 2 views; UI shell, overlay layer, score scale | yes: every Epic 2 UI story |
| `ui-complexity-scoring` | → `ariadne-calibration` | Joined-flow model (`JoinedFlowDecl`, seam) | yes: 7 sign-up → first post |
| `ariadne-calibration` | → `ui-complexity-scoring` | None (Epic 1 never waits on Epic 2) | no |

### Contracts Epic 1 must ship for Epic 2

**1. Scores as raw values, curves at read time.** `scores.json` stays raw (C2): it never contains scores or a curves name. `scoreSubject()` and `scoreSnapshot()` (C3) are pure and exported from `src/measure/tree.ts`, so Epic 2's re-grade diff is a loop: build `ScoredSnapshot`s under versions N and N+1 and compare them. `ScoredInput`, `ScoredSnapshot`, `StaleReason` and `ResolvedMeasureConfig` are that diff's full input surface. `loadScores(id, { curves })` accepts `'current' | 'none' | name`. The curves store reads immutable `CurvesFile`s and `current.json` (Decision 1). Epic 1 also ships a `setCurrent()` helper used only by tests. Epic 2 adds `curves derive`, the re-grade diff, `curves accept` (which moves the pointer and appends `history`) and `curves export`. `Anchor.statistic` already allows both `'median'` and `'p10'`, so Epic 2 can record whichever rule §3b #5 dictates.

**2. The v2 schema fields Epic 2 fills.** `State.styles` (5b), `State.contrastSamples` and `State.audits` (5a), `stats.auditSec` and `stats.styleSec` (5a/5b), `RawPage.styles` and `RawPage.contrastSamples` (collector side), and `Snapshot.exemplar` (6a). `Snapshot.robots`, `RiskKind 'robots'` and `stats.checkpointSec` are already live from Epic 1. Epic 2 fills these and never adds to them (R1). The `--audits on|off` crawl flag listed in horizontal L6 is Epic 2's (5a), not Epic 1's.

**3. Measure extensibility.** The leaf registry (`LeafDef`) and `FamilyId` already name `accessibility`, `consistency` and `visual`. Every leaf lives under its real family, with a `level` (`state | flow | app`) in place of a fake `app` family. Token drift (5b) is therefore e.g. `consistency.tokenDrift@app`, a registered leaf in the member `app` block. Registering a leaf bumps `registryVersion`: older snapshots read as `leaves-added` (valid, re-measurable), not stale. Until an accepted curves version anchors the new leaf, it is **excluded** from its family and shown `uncalibrated` (C3), so adding a leaf never nulls an existing family.

**4. The overlay.** C6 at `ARIADNE_HOME/targets/<target>/overlay.json`. Signed-in flayr (7) is a different target name or role, and acceptance works the same way.

**5. The run queue and jobs registry.** C9 with `'exemplar-batch'`, `'curves-derive'` and `'curves-accept'` reserved in `JobKind`. Epic 2 implements the exemplar-batch `JobHandler` (sequential sites, batch manifest, enforced third-party profile) and receives the worker's `LockHandle` through `WorkerContext`. It must pass the handle to `runCrawlSet({ lockHeld })`, never call `acquireLock` (R22). Signed-in chunks are ordinary `crawl-set-chunk` jobs. A chunk is one member's session, rotating members. The "5 completed flayr chunks" exit rule reads only `CheckpointV2.chunk.completed` per member (Decision 8), never a counter of its own.

**6. What ratings depend on.** `FlowId` (Decision 6: config `id` slug, `auto:<stateId>`, `sugg-<shortid>` for accepted suggestions, renamable only while unrated), `FeatureId` from `featureIdFor()`, state signatures (`src/signature.ts`, unchanged), and `State.route` + `State.title` for the fallback key. Epic 1 promises these ids are stable across re-measures of the same graph and across crawls when the screen is unchanged. The signature algorithm is not modified in Epic 1.

**7. UI hand-offs.** G1's approved designs cover Epic 2's views. The shell's `ScoreScale` legend, `MetricTree` panel and `ScreenshotOverlay` component (a box-layer API taking `{box, kind, label}[]`) are built so Epic 2's a11y and contrast overlays are a new layer kind, not a new component. The curves selector and the "relative" quantile colouring already exist in the States table. Epic 2's derive and accept commands register jobs in `ARIADNE_HOME/jobs/` (kinds `curves-derive`, `curves-accept`), so the UI's `useJob`/`JobProgress` covers them with no new polling code. Epic 2 views arrive from G1 at wireframe fidelity and are re-reviewed at Epic 2's gate.

**8. Joined flows.** `JoinedFlowDecl` and seam rendering are proven on a two-segment fixture flow in 4a. Epic 2 only declares the real sign-up → first-post flow.

### Shared state conventions

- `runs/<id>/`: `graph.json`, `graph.sqlite`, `checkpoint.json`, `screens/`, `scores.json`, `scores.sqlite`, `features.json`, `walkthroughs.json`, `suggestions.json`; Epic 2 adds `audits/<stateId>.<engine>.json`. Crawls write the snapshot artifacts, `measure` writes scores, and the read lib and UI read everything. Git-ignored.
- `runs/sets/<setId>/`: `set.json` (crawl-set runner) and `scores-set.json` (measure). Epic 2's exemplar batch writes its manifest beside them as `runs/batches/<batchId>/manifest.json` (Epic 2 pins the shape).
- `ARIADNE_HOME/targets/<target>/overlay.json`: written by the CLI only, read by the crawler and read lib.
- `ARIADNE_HOME/queue/<id>.json` (immutable `QueueJob`) and `queue/worker.lock`: written by the CLI and worker.
- `ARIADNE_HOME/jobs/<id>.json` (mutable `JobStatus`) and `jobs/<id>.cancel`: written by whichever process owns the job (worker, `measure`; Epic 2: derive, accept). The read lib and UI read them.
- `ARIADNE_HOME/curves/` (Decision 1): Epic 1 reads it; Epic 2 writes it.
- `ARIADNE_HOME/ratings/<target>.jsonl` and `ARIADNE_HOME/secrets/`: Epic 2 only. `src/paths.ts` from Epic 1 resolves them.
- Committed: `configs/<target>.measure.json` (people + `flows export`), `configs/<target>.priorities.json`, `docs/runs/`. In Epic 2: `curves/` exports, `configs/exemplars/*.json`, `data/ratings/`.

### Handoff points

- `schema-v2-contract` merged (1a) → unblocks → Epic 2 story writing for 5a/5b (field shapes final). Epic 2 planners review C1 at their gate.
- `metric-tree-rollup` + `curves-lognormal` (3a) → unblocks → `calibration-derive` (Epic 2 6b), which can be built against synthetic sets.
- `crawl-run-queue` (2a) → unblocks → `exemplar-crawl-batch` (Epic 2 6a).
- `flayr-signed-out-full-chunks` reaching 5 completed chunks (Decision 8) → unblocks → `calibration-crawl-runs` (Epic 2 6a; founder exit rule).
- `leaves-levels-connectivity`, `coverage-flags`, `path-selection-leaves` (3b/4a) → unblock → the full leaf set for `calibration-derive`. Epic 2's own 5a/5b complete the rest.
- `feature-inventory` (2c) + `flows-resolve` (4a) → unblock → `ratings-store-cli` (Epic 2 6c).
- `crawl-mode-flows` (2c), `target-overlay-cli` (2b), `ui-suggestions-panel` (4b) and `flows-resolve` (4a) → unblock → Epic 2 Step 7 (signed-in flayr), together with G3.
- `ui-design-pass` (G1) + `ui-crawl-sets-list` (1d) + `ui-metric-tree-panel` (3b) + `ui-states-table` (3a) → unblock → Epic 2 UI stories (`ui-calibration-set-inspector`, `ui-calibration-review`, `ui-seq-rating`, `ui-peoples-ease`, `ui-ratings-list`, `family-accessibility` overlays).

The handoff list above is the cross-epic edge list. Epic 2's own `/plan` turns it into `depends_on` entries on its stories, which keep the vertical plan's story ids.
