// The read library (contract C11): the one way the CLI and the UI read what Ariadne has written.
//
// Rules for every module under src/read:
// - No path to node:sqlite, and no import of src/store.ts (which imports it). test/read.test.ts
//   walks the import graph from this file and fails otherwise (D2).
// - Roots come from src/paths.ts (ARIADNE_RUNS, ARIADNE_HOME) or from the code that calls
//   createReadApi(). Nothing this file exports takes a root or a path: its functions take ids
//   (snapshot, state, job), values already read (a ScoresFile), or nothing, so request input can never
//   select a file. test/read.test.ts checks the export list against an allowlist.
// - Modules under src/read also hold path-taking helpers for trusted local callers (the CLI,
//   src/store.ts, src/measure): resolveIn/openIn/readTextIn/readBytesIn (validate.ts),
//   readGraphJson (graph-json.ts) and readScoresFileAtPath/scoresStalenessAtPath/loadScoresIn/
//   curvesReaderIn/scoresBytesStaleness/leafQuantilesIn/flowQuantilesIn (scores.ts), loadFeaturesIn/loadWalkthroughsIn/loadOverlayIn/
//   loadSuggestionsIn/readSetSuggestionsIn (artifacts.ts), loadSetScoresIn
//   (set-scores.ts), activeSetIdsIn/readQueueJobIn/loadQueueIn/loadProgressIn
//   (queue.ts) and readRun/summarizeRun/listCrawlSetsIn/listSnapshotsIn/listRunsIn/sameRouteIn (sets.ts). They
//   are imported from their own modules and never re-exported here, so the UI server, which imports
//   only this file, cannot reach them.
// - Every id, name or path a caller passes is checked by its validator in validate.ts, every file
//   path is built with resolveIn(), and every file is read through openIn(), which checks the
//   descriptor it opened. Nothing below the runs root is reached through a symlink. A refusal is a
//   NotFoundError, whatever the reason.
// - Every call opens its files again (through openIn) and stamps each open descriptor with fstat (dev,
//   ino, size, mtime and, for most, ctime). A file whose stamp is unchanged is not read or parsed again:
//   its recorded hash or parsed result is used. A changed stamp reads and parses the file again.
//   - The scores, sameRoute, run-summary and screenshot caches (t-048, t-038: src/read/scores.ts
//     openFileIn and settled, sets.ts, screenshot.ts) trust a stamp only once the file had settled (a
//     second old) when it was recorded, and the scores caches are keyed by the sha256 of the bytes:
//     loadScores' scored result (scores.json + curves version), the parsed scores.json (shared by
//     loadScores and leafQuantiles), leafQuantiles' result (every member it covers).
//   - The quality findings (src/read/findings.ts) and the crawl progress (src/read/queue.ts) are kept by
//     stamp alone.
import type { CoverageCounts, LeafRegistry, SetScoresFile, StaleReason } from '../measure/scores.ts';
import type { CrawlMode, Graph, SnapshotMeta, ViewportClass } from '../model.ts';
import type { CrawlSetManifest, CrawlSetMember } from '../crawl/crawl-set-types.ts';
import type { QueueJob } from '../crawl/queue-types.ts';
import { ConfigError, type ResolvedViewport } from '../config.ts';
import { ariadneHome, curvesRepoDir, PathEscapeError, runsRoot } from '../paths.ts';
import type { JobStatus } from '../jobs.ts';
import type { FeaturesFile } from '../measure/features.ts';
import { loadFeaturesIn, loadOverlayIn, loadSuggestionsIn, loadWalkthroughsIn, type SetSuggestion } from './artifacts.ts';
import type { Overlay } from '../crawl/overlay-format.ts';
import type { WalkthroughsFile } from '../crawl/walkthrough.ts';
import { listJobsIn, loadJobIn, loadProgressIn, loadQueueIn } from './queue.ts';
import { REGISTRY } from '../measure/leaves/registry.ts';
import { curvesReaderIn, flowQuantilesIn, leafQuantilesIn, loadScoresIn, overlayFlowsIn, type FlowQuantiles, type LeafQuantiles, type LoadedScores } from './scores.ts';
import { loadRunQualityIn } from './findings.ts';
import type { RunQuality } from '../quality/viewer-types.ts';
import { readScreenshotIn, screenshotPathsIn, type ScreenshotFile } from './screenshot.ts';
import { loadSetScoresIn } from './set-scores.ts';
import { listCrawlSetsIn, listRunsIn, listSnapshotsIn, readCrawlSetManifest, readRun, sameRouteIn } from './sets.ts';
import { isFileIn, isScreenshotPath, isSetId, isSnapshotId, isStateId, NotFoundError, resolveIn } from './validate.ts';
import type { CurvesFile, CurvesSelection } from '../measure/curves.ts';
import type { ScoredSnapshot } from '../measure/tree.ts';

export { ENGINE_B_SECONDS_KEY, flowTimingLabel, rankStates, UnsupportedScoresError, type RankedState } from './scores.ts';
export { familiesCounted, leavesCounted } from '../measure/tree.ts';
export { stateCoverage } from './sets.ts';
export {
  isCurvesName, isFlowId, isJobId, isScreenshotPath, isSetId, isSnapshotId, isStateId, isSuggestionId, isTargetSlug, JOB_ID_RE, NoScoresError, NotFoundError,
} from './validate.ts';
export { CheckpointTooLargeError, CorruptJobError } from './queue.ts';
export { UnsupportedFeaturesError, UnsupportedWalkthroughsError } from './artifacts.ts';
export { OverlayError, UnsupportedOverlayError } from '../crawl/overlay-format.ts';
export type { Finding, Findings, JudgedState, JudgedTile, Judgement, JudgementArtifact, QualityArtifact, RunQuality } from '../quality/viewer-types.ts';
export type { Overlay, OverlayPriority } from '../crawl/overlay-format.ts';
export type { CliEnvelope, JobErrorCode, JobKind, JobStatus } from '../jobs.ts';
export type { QueueJob } from '../crawl/queue-types.ts';
export type { FlowQuantiles, LeafQuantiles, LoadedScores } from './scores.ts';
export type { FamilyId, FlowId, FlowRecord, LeafDef, LeafId, LeafRegistry, LeafScope, LeafValue, QualifiedLeafId, ScoresFile } from '../measure/scores.ts';
export type { FlowPath, Operator, PathStep, PathTiming } from '../measure/engines/types.ts';
export type { ViewportClass } from '../model.ts';
export type { ScreenshotFile } from './screenshot.ts';
export type { Anchor, AnchorKey, CurvesFile, CurvesSelection } from '../measure/curves.ts';
export type { FamilyReason, ScoredFamily, ScoredLeaf, ScoredSnapshot, ScoredSubject } from '../measure/tree.ts';
export type { Feature, FeatureId, FeaturesFile } from '../measure/features.ts';
export type { Walkthrough, WalkthroughsFile } from '../crawl/walkthrough.ts';
export type { SetSuggestion, SuggestionStatus } from './artifacts.ts';
export type { Suggestion, SuggestionEvidence, SuggestRule } from '../measure/suggest.ts';

/**
 * The leaf registry (src/measure/leaves/registry.ts) as data, for the UI's column picker and headers
 * (families, units, scopes, informational): a frozen copy, so no caller can change what Measure and
 * the tree read. A constant, not a function: it takes nothing and reads no file (ui-states-table).
 */
export const LEAF_REGISTRY: LeafRegistry = deepFrozen(structuredClone(REGISTRY));

function deepFrozen<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) deepFrozen(x);
    Object.freeze(v);
  }
  return v;
}

/**
 * The version of this front door. ui/scripts/check-trace.mjs looks for this name in the UI's
 * standalone server output to prove the read library was bundled (D8, packaging half); the UI's
 * facade (ui/lib/read.ts) checks the value it was written against.
 */
export const READ_API_VERSION = 1;

// ---------- C11 types ----------

// C2 types (CoverageCounts, StaleReason, SetScoresFile) are declared once, in src/measure/scores.ts,
// which has no path to node:sqlite; they are re-exported here for the read library's callers.
export type { CoverageCounts, SetScoresFile, StaleReason };

// Shapes pinned by C3, C6, C7, C9 and C10 whose modules have not landed yet. They are opaque
// and not exported, so nothing can depend on them. The story that creates the owning module
// replaces its alias here with an import of the real type (FeaturesFile: feature-inventory;
// WalkthroughsFile: crawl-mode-flows; Overlay: target-overlay-cli; Suggestion: flows-accept-cli).
/** CrawlSetManifest['status'] (C10), from the crawl set's pure type module. */
type CrawlSetStatus = CrawlSetManifest['status'];

/**
 * The whole read API, as C11 pins it. createReadApi() returns the part that exists today
 * (AvailableReadApi); a story that implements a function adds its name there.
 */
export interface ReadApi {
  listCrawlSets(): CrawlSetListing[];
  listSnapshots(): SnapshotSummary[];
  /**
   * Additive to C11 (ui-crawl-sets-list): listCrawlSets() and the snapshots outside every listed set,
   * in one pass over the runs root, so the home view reads each member graph once.
   */
  listRuns(): { sets: CrawlSetListing[]; others: SnapshotSummary[] };
  loadGraph(id: string): Graph;
  loadScores(id: string, o?: { curves?: CurvesSelection }): ScoredSnapshot & { stale: StaleReason | null };
  loadSetScores(setId: string): SetScoresFile;
  loadRunQuality(id: string): RunQuality;
  loadFeatures(id: string): FeaturesFile | null;
  loadWalkthroughs(id: string): WalkthroughsFile | null;
  loadSuggestions(setId: string): SetSuggestion[];   // (Suggestion & { status: 'new' | 'accepted' | 'rejected'; viewports: string[] })[]
  loadOverlay(target: string): Overlay | null;
  loadQueue(): { jobs: QueueJob[]; status: JobStatus[] };
  loadJob(id: string): JobStatus | null;
  listJobs(o?: { active?: boolean }): JobStatus[];
  loadProgress(runDir: string): JobStatus['progress'];
  listCurves(): { name: string; current: boolean }[];
  loadCurves(name: string): CurvesFile;
  /** Throws for anything that resolves outside the runs root. */
  screenshotPath(snapshotId: string, stateId: string): string;
  /**
   * Additive to C11 (ui-state-detail): the bytes and media type of the file screenshotPath() resolves,
   * read through the descriptor-verified reader (openIn, O_NOFOLLOW), never by path. The UI's
   * screenshot route serves only this. Throws NotFoundError for anything screenshotPath() refuses and
   * for a file that is gone, a symlink, or not the image type its extension names.
   */
  loadScreenshot(snapshotId: string, stateId: string): ScreenshotFile;
  /**
   * ui-viewport-switcher: for state `stateId` of member `snapshotId`, one key per OTHER crawled member
   * of crawl set `setId` whose graph can be read, mapping to its sorted state ids with the same
   * same-route key (src/measure/same-route.ts), [] for none. Pending members are not keys.
   */
  sameRoute(setId: string, snapshotId: string, stateId: string): Record<string, string[]>;
  /**
   * Additive to C11 (ui-states-table): the within-set quantile of every ok raw state-leaf value over
   * the set's members of `viewportClass`, at `scope` (a leaf with only a 'whole' value counts under
   * both). Keys: `${leafId}@state`, then `${snapshotId}:${stateId}`; value (below + 0.5 * equal) / n.
   */
  leafQuantiles(setId: string, o: { viewportClass: ViewportClass; scope: 'fold' | 'page' }): LeafQuantiles;
  /**
   * Additive to C11 (ui-flows): the within-set quantile of every ok raw flow-leaf value (path.*, scope
   * 'whole') over every flow of the set's members of `viewportClass`. Keys: `${leafId}@flow`, then
   * `${snapshotId}:${flowId}`; value (below + 0.5 * equal) / n. ui-engine-ab adds engine B's stored
   * seconds (timings.B.seconds, not a leaf) under ENGINE_B_SECONDS_KEY ('timings.B@flow'), same keys.
   */
  flowQuantiles(setId: string, o: { viewportClass: ViewportClass }): FlowQuantiles;
  /**
   * Additive to C11 (ui-states-table): a crawl set's target, role and viewport rows from set.json only,
   * without reading any member graph (listCrawlSets reads every member graph of every set), for the
   * States table's member tabs.
   */
  loadSetViewports(setId: string): SetViewports;
}

/** What loadSetViewports returns: set.json's identity and one row per viewport, in manifest order. */
export interface SetViewports {
  id: string;
  target: string;
  role: string;
  viewports: CrawlSetViewport[];
}

export interface CrawlSetSummary {
  id: string;
  target: string;
  role: string;
  mode: CrawlMode;
  createdAt: string;
  status: CrawlSetStatus;
  /** An active job targets it: a queued or running JobStatus whose QueueJob (ARIADNE_HOME/queue/<id>.json) has this setId. */
  running: boolean;
  /** The SnapshotSummary of every member whose graph can be read, in manifest order. Pending members have none. */
  members: SnapshotSummary[];
  // The three fields below are additive to C11 (ui-crawl-sets-list), in the way CrawlSetMember.note is
  // additive to C10 (recorded in the outline's C11): C11's members[] cannot hold a pending member (no
  // snapshot) or a viewport's size, and the G1 brief (view 1a) lists a set whose set.json cannot be read.
  /** Always true here: a set whose set.json cannot be read is an UnreadableCrawlSet instead. */
  readable: true;
  /** One row per set.json viewport, in manifest order, with the member's crawl status and snapshot id (null while pending). */
  viewports: CrawlSetViewport[];
  /** scores-set.json no longer matches the members: a member hash (graph.json or scores.json bytes) differs, or the file is not this set's. */
  scoresSetStale: boolean;
}

/**
 * A set directory whose set.json is missing or malformed (additive to C11): only what is known
 * without the manifest, so no made-up target, role or mode can be shown. createdAt comes from the
 * UTC stamp in the id.
 */
export interface UnreadableCrawlSet {
  id: string;
  createdAt: string;
  running: boolean;
  readable: false;
}

/** What listCrawlSets returns per set directory: a summary, or the unreadable marker (discriminated on `readable`). */
export type CrawlSetListing = CrawlSetSummary | UnreadableCrawlSet;

/** One viewport of a crawl set and the state of its member (additive to C11, see CrawlSetSummary.viewports). */
export interface CrawlSetViewport {
  name: string;
  class: ViewportClass;
  width: number;
  height: number;
  isMobile: boolean;
  hasTouch: boolean;
  source: ResolvedViewport['source'];
  /** set.json's member status: 'pending' until the member's crawl starts. */
  status: CrawlSetMember['status'];
  /** The member's snapshot (run directory) id; null while pending. */
  snapshotId: string | null;
}

export interface SnapshotSummary {
  /** The name of the run directory, which is the id every ReadApi function takes. The crawler names the directory after snapshot.id. */
  id: string;
  target: string;
  role: string;
  viewportName: string;
  viewportClass: ViewportClass;
  crawlSet: string | null;
  status: SnapshotMeta['status'];
  states: number;
  edges: number;
  /** Per state, by the one coverage rule (stateCoverage). */
  coverage: CoverageCounts;
  /** CheckpointV2.chunk.completed (C9's one chunk counter); 0 without a version-2 checkpoint.json. */
  chunksCompleted: number;
  /** present: scores.json exists. stale: the C2 staleness of scores.json against graph.json (null: fresh, or not present). */
  scores: { present: boolean; stale: StaleReason | null };
}

/** The ReadApi functions that exist today. */
export type AvailableReadApi = Pick<ReadApi,
  'listCrawlSets' | 'listRuns' | 'listSnapshots' | 'loadGraph' | 'screenshotPath' | 'loadJob' | 'listJobs' | 'loadScores' | 'listCurves' | 'loadCurves'
  | 'loadFeatures' | 'loadWalkthroughs' | 'loadScreenshot' | 'leafQuantiles' | 'flowQuantiles' | 'loadSetViewports' | 'sameRoute' | 'loadSetScores' | 'loadOverlay'
  | 'loadQueue' | 'loadProgress' | 'loadSuggestions' | 'loadRunQuality'>;

/** Where the library reads from. Set by code or by the environment (src/paths.ts), never by a request. */
export interface ReadRoots {
  /** Holds one directory per snapshot, plus sets/. */
  runsRoot: string;
  /** ARIADNE_HOME: targets, queue, jobs and curves (ARIADNE_HOME/curves). */
  home: string;
  /**
   * The repo's committed curves/, the read-only second curves source. Omitted or null: no repo source.
   * The default roots take it from ARIADNE_CURVES_REPO at run time (curvesRepoDir() in src/paths.ts).
   */
  curvesRepo?: string | null;
}

// ---------- helpers ----------

const VIEWPORT_CLASSES: readonly ViewportClass[] = ['desktop', 'tablet', 'mobile', 'custom'];

/** A short form of a caller's value for an error message. The value can be anything, so it is never converted. */
function shown(v: unknown): string {
  return typeof v === 'string' ? JSON.stringify(v.slice(0, 80)) : `(a ${v === null ? 'null' : typeof v})`;
}

/**
 * The graph of the run directory `id` (readRun in ./sets.ts): graph.json when there is one, else
 * checkpoint.json's graph. Throws NotFoundError for an id that is malformed or unknown, or whose
 * directory or graph file is a symlink or resolves outside the runs root.
 */
function readRunGraph(root: string, id: string): Graph {
  return readRun(root, id).graph;
}

// ---------- the API ----------

export function createReadApi(
  roots: ReadRoots = { runsRoot: runsRoot(), home: ariadneHome(), curvesRepo: curvesRepoDir() },
): AvailableReadApi {
  const root = resolveIn(roots.runsRoot);

  function loadGraph(id: string): Graph {
    return readRunGraph(root, id);
  }

  /**
   * Every v2 snapshot under the runs root, newest first. A directory is skipped when its name is
   * not a snapshot id, it has no graph, its graph has another schemaVersion or cannot be read, or
   * it (or its graph file) is a symlink or resolves outside the runs root: one bad directory never
   * breaks the list, and a snapshot is never listed twice under an alias.
   */
  function listSnapshots(): SnapshotSummary[] {
    return listSnapshotsIn(root, roots.home);
  }

  /**
   * Every crawl set under <runs root>/sets, newest first, with its members' summaries, `running` from
   * the jobs registry and the queue files, and the facts its badges show (src/read/sets.ts). One bad
   * set never breaks the list.
   */
  function listCrawlSets(): CrawlSetListing[] {
    return listCrawlSetsIn(root, roots.home);
  }

  /** listCrawlSets plus the snapshots outside every listed set, reading each run directory once (src/read/sets.ts). */
  function listRuns(): { sets: CrawlSetListing[]; others: SnapshotSummary[] } {
    return listRunsIn(root, roots.home);
  }

  /**
   * The absolute path of a state's screenshot file. The stored path comes from graph.json, so it is
   * not trusted: it must be one webp or png file directly in screens/ (isScreenshotPath), and that
   * file must be a regular file of this snapshot, reached through no symlink. A state with no
   * screenshot or no file is refused too. The caller opens the returned path later, so it must not
   * hand it to anything that can change the runs root in between (D2).
   */
  function screenshotPath(snapshotId: string, stateId: string): string {
    if (!isStateId(stateId)) throw new NotFoundError(`No state ${shown(stateId)}`);
    // One graph parse per snapshot while its graph file is unchanged (t-038; src/read/screenshot.ts).
    const paths = screenshotPathsIn(root, snapshotId);
    if (!paths.has(stateId)) throw new NotFoundError(`No state ${shown(stateId)} in snapshot ${shown(snapshotId)}`);
    const refused = (): NotFoundError => new NotFoundError(`No screenshot for state ${stateId} in snapshot ${snapshotId}`);
    const stored = paths.get(stateId);
    if (!isScreenshotPath(stored)) throw refused();
    try {
      if (isFileIn(root, snapshotId, stored)) return resolveIn(root, snapshotId, stored);
    } catch (e) {
      if (!(e instanceof PathEscapeError)) throw e;
    }
    throw refused();
  }

  /** The screenshot of a state, resolved by screenshotPath() and read through openIn (src/read/screenshot.ts). */
  function loadScreenshot(snapshotId: string, stateId: string): ScreenshotFile {
    const file = readScreenshotIn(root, screenshotPath(snapshotId, stateId));
    if (file === null) throw new NotFoundError(`No screenshot for state ${shown(stateId)} in snapshot ${shown(snapshotId)}`);
    return file;
  }

  /** The status of job `id` (ARIADNE_HOME/jobs/<id>.json), or null for a malformed, unknown or symlinked id (src/read/queue.ts). */
  function loadJob(id: string): JobStatus | null {
    return loadJobIn(roots.home, id);
  }

  /** Every job, in queue order; `active` keeps queued and running ones (src/read/queue.ts). */
  function listJobs(o?: { active?: boolean }): JobStatus[] {
    return listJobsIn(roots.home, o);
  }

  /**
   * The run queue (ARIADNE_HOME/queue + jobs; src/read/queue.ts loadQueueIn): running first, then
   * queued in FIFO order, then finished ones, newest first; jobs[i] is status[i]'s QueueJob. Read-only.
   */
  function loadQueue(): { jobs: QueueJob[]; status: JobStatus[] } {
    return loadQueueIn(roots.home);
  }

  /**
   * The live progress of run directory `runDir` (a snapshot id) from its CheckpointV2, or null for a
   * malformed, unknown or symlinked id or a missing, v1 or corrupt checkpoint; CheckpointTooLargeError
   * for one over 64 MiB. Cached by the file's identity (src/read/queue.ts).
   */
  function loadProgress(runDir: string): JobStatus['progress'] {
    return loadProgressIn(root, runDir);
  }

  /** Read per call, so a symlink swapped in for ARIADNE_HOME/curves later is still refused. */
  const curves = () => curvesReaderIn(roots.home, roots.curvesRepo);

  /**
   * scores.json of snapshot `id`, scored at read time under the curves `o.curves` selects ('current'
   * by default; while the pointer is null that is no curves, so every leaf is uncalibrated), with
   * its staleness against graph.json. Throws NotFoundError for a malformed or unknown id or curves
   * name, a snapshot with no scores.json (NoScoresError, only then), or a file or directory outside
   * its root (src/read/scores.ts).
   */
  function loadScores(id: string, o?: { curves?: CurvesSelection }): LoadedScores {
    // The target overlay's accepted flows are part of the measure config measure would use now
    // (flows-accept-cli): read per call, by the same rule as the list badges (src/read/scores.ts).
    return loadScoresIn(root, curves(), id, o, overlayFlowsIn(roots.home));
  }

  /** Every curves version in ARIADNE_HOME/curves and the repo's curves/, with which one is current. */
  function listCurves(): { name: string; current: boolean }[] {
    return curves().listCurves();
  }

  /** The validated curves file `name`; NotFoundError for a malformed, unknown or symlinked one. */
  function loadCurves(name: string): CurvesFile {
    return curves().loadCurves(name);
  }

  /**
   * features.json of snapshot `id` (C7), or null when the snapshot has none yet. Throws NotFoundError
   * for a malformed or unknown id or a directory or file outside the runs root, and
   * UnsupportedFeaturesError for another featuresVersion (src/read/artifacts.ts).
   */
  function loadFeatures(id: string): FeaturesFile | null {
    return loadFeaturesIn(root, id);
  }

  /**
   * walkthroughs.json of snapshot `id` (C7), or null when the snapshot has none (only flows-mode and
   * --flows-first crawls write one). Throws NotFoundError for a malformed or unknown id or a directory
   * or file outside the runs root, and UnsupportedWalkthroughsError for another walkthroughsVersion
   * (src/read/artifacts.ts).
   */
  function loadWalkthroughs(id: string): WalkthroughsFile | null {
    return loadWalkthroughsIn(root, id);
  }

  /**
   * The uncommitted overlay of `target` (C6, ARIADNE_HOME/targets/<target>/overlay.json), or null when
   * it has none. NotFoundError for a target that is not a slug, or a target directory or overlay.json
   * that is a symlink or resolves outside ARIADNE_HOME; UnsupportedOverlayError for another
   * overlayVersion; OverlayError for a file that fails validation (src/read/artifacts.ts). Read per
   * call, so the UI sees a CLI write at once.
   */
  function loadOverlay(target: string): Overlay | null {
    return loadOverlayIn(roots.home, target);
  }

  /**
   * C11 loadSuggestions (flows-accept-cli; src/read/artifacts.ts loadSuggestionsIn): crawl set `setId`'s
   * suggestions, deduped by id across its members with the viewports that found each, and the status
   * from the target overlay ('new' when it has none), by score, then earliest firstSeenAt, then id. The set id is checked with isSetId before any path
   * is built; set.json and every member's suggestions.json are read through openIn() under the runs
   * root, so a member whose directory or file is a symlink or resolves outside it is skipped.
   * NotFoundError for a malformed, unknown or symlinked set id. Read per call.
   */
  function loadSuggestions(setId: string): SetSuggestion[] {
    return loadSuggestionsIn(root, roots.home, setId);
  }

  /**
   * set.json of crawl set `setId`. The id is checked with isSetId (validate.ts) before any path is
   * built; the file is read through openIn() under the runs root, so a set directory or set.json that is
   * a symlink, or anything resolving outside the runs root, is refused. Every refusal, and a missing or
   * malformed manifest, is NotFoundError.
   */
  function readSet(setId: string): CrawlSetManifest {
    const refused = (): NotFoundError => new NotFoundError(`No crawl set ${shown(setId)}`);
    if (!isSetId(setId)) throw refused();
    try {
      return readCrawlSetManifest(root, setId);
    } catch (e) {
      if (e instanceof ConfigError || e instanceof PathEscapeError) throw refused();
      throw e;
    }
  }

  /**
   * Within-set quantiles for crawl set `setId` (src/read/scores.ts leafQuantilesIn): the members of
   * `o.viewportClass` come from set.json (readSet); their scores.json files are read through openIn().
   * NotFoundError for a malformed, unknown or symlinked set id and for an unknown class or scope.
   */
  function leafQuantiles(setId: string, o: { viewportClass: ViewportClass; scope: 'fold' | 'page' }): LeafQuantiles {
    const m = readSet(setId);
    const viewportClass: unknown = o?.viewportClass;
    const scope: unknown = o?.scope;
    if (!VIEWPORT_CLASSES.includes(viewportClass as ViewportClass) || (scope !== 'fold' && scope !== 'page')) {
      throw new NotFoundError(`No ${shown(viewportClass)} members at scope ${shown(scope)} in crawl set ${shown(setId)}`);
    }
    const ids = m.viewports.flatMap((v, i) => (v.class === viewportClass && m.members[i]?.snapshotId ? [m.members[i].snapshotId as string] : []));
    return leafQuantilesIn(root, m.id, ids, { viewportClass: viewportClass as ViewportClass, scope });
  }

  /**
   * Within-set flow quantiles for crawl set `setId` (src/read/scores.ts flowQuantilesIn): members of
   * `o.viewportClass` from set.json (readSet), their scores.json read through openIn(). NotFoundError
   * for a malformed, unknown or symlinked set id and for an unknown class.
   */
  function flowQuantiles(setId: string, o: { viewportClass: ViewportClass }): FlowQuantiles {
    const m = readSet(setId);
    const viewportClass: unknown = o?.viewportClass;
    if (!VIEWPORT_CLASSES.includes(viewportClass as ViewportClass)) {
      throw new NotFoundError(`No ${shown(viewportClass)} members in crawl set ${shown(setId)}`);
    }
    const ids = m.viewports.flatMap((v, i) => (v.class === viewportClass && m.members[i]?.snapshotId ? [m.members[i].snapshotId as string] : []));
    return flowQuantilesIn(root, m.id, ids, { viewportClass: viewportClass as ViewportClass });
  }

  /** Crawl set `setId`'s identity and viewport rows from set.json (readSet), reading no member graph. */
  function loadSetViewports(setId: string): SetViewports {
    const m = readSet(setId);
    return {
      id: m.id,
      target: m.target,
      role: m.role,
      viewports: m.viewports.map((v, i) => ({
        name: v.name, class: v.class, width: v.width, height: v.height, isMobile: v.isMobile === true, hasTouch: v.hasTouch === true,
        source: v.source, status: m.members[i].status, snapshotId: m.members[i].snapshotId,
      })),
    };
  }

  /**
   * C11 sameRoute (src/read/sets.ts sameRouteIn): the three ids are checked with their validators
   * before anything is read; set.json comes from readSet, member graphs and scores-set.json through
   * openIn() under the runs root. Every refusal is NotFoundError.
   */
  function sameRoute(setId: string, snapshotId: string, stateId: string): Record<string, string[]> {
    if (!isSetId(setId) || !isSnapshotId(snapshotId) || !isStateId(stateId)) {
      throw new NotFoundError(`No state ${shown(stateId)} of snapshot ${shown(snapshotId)} in crawl set ${shown(setId)}`);
    }
    return sameRouteIn(root, readSet(setId), snapshotId, stateId);
  }

  /**
   * scores-set.json of crawl set `setId` (C2 SetScoresFile; ui-app-overview reads its featureCompleteness):
   * the id is checked and set.json read by readSet() first, then the file is read through openIn() and
   * validated (src/read/set-scores.ts). NotFoundError for a malformed, unknown or symlinked set id or
   * file; NoScoresError when the set was never measured as a set; UnsupportedScoresError for a file
   * that is not this set's SetScoresFile.
   */
  function loadSetScores(setId: string): SetScoresFile {
    return loadSetScoresIn(root, readSet(setId).id);
  }

  return {
    listCrawlSets, listRuns, listSnapshots, loadGraph, screenshotPath, loadJob, listJobs, loadScores, listCurves, loadCurves, loadFeatures,
    loadWalkthroughs, loadScreenshot, leafQuantiles, flowQuantiles, loadSetViewports, sameRoute, loadSetScores, loadOverlay, loadQueue, loadProgress,
    loadSuggestions, loadRunQuality: (id: string) => loadRunQualityIn(root, id),
  };
}
