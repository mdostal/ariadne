import "server-only";
// The UI's only door to the read library (contract C11, src/read/index.ts, aliased @ariadne/read).
// Every server component and route imports the read library through this file and nowhere else;
// ui/scripts/check-trace.mjs and test/ui-read-bridge.test.ts enforce that. The `server-only` import
// above makes `next build` fail when a client component imports this file, so node-only code (node:fs
// reads of the runs root) can never reach a browser bundle.
//
// Roots come from the environment through src/paths.ts (ARIADNE_HOME, ARIADNE_RUNS and
// ARIADNE_CURVES_REPO, set by `ariadne ui` or the e2e, read at run time), never from a request:
// nothing here takes a root or a path. Each call opens and fstat-stamps the files again; a file whose
// stamp has not changed (and had settled) is not read or parsed again, its cached result is used (the
// read caches, src/read/index.ts header and src/read/scores.ts).
import * as readLibrary from "@ariadne/read";
import type {
  AvailableReadApi, CrawlSetListing, CurvesSelection, FeaturesFile, FlowQuantiles, JobStatus, LeafQuantiles, LoadedScores, Overlay, QueueJob,
  ScreenshotFile, SetScoresFile, SetSuggestion, SetViewports, SnapshotSummary, ViewportClass, WalkthroughsFile,
} from "@ariadne/read";

export {
  CheckpointTooLargeError,
  CorruptJobError,
  ENGINE_B_SECONDS_KEY,
  familiesCounted,
  flowTimingLabel,
  leavesCounted,
  isFlowId,
  isJobId,
  isSetId,
  isSnapshotId,
  isStateId,
  isTargetSlug,
  LEAF_REGISTRY,
  NoScoresError,
  NotFoundError,
  stateCoverage,
  UnsupportedFeaturesError,
  UnsupportedOverlayError,
  UnsupportedScoresError,
  UnsupportedWalkthroughsError,
  type CoverageCounts,
  type CrawlSetListing,
  type CrawlSetSummary,
  type CrawlSetViewport,
  type CurvesSelection,
  type FamilyId,
  type Feature,
  type FeatureId,
  type FeaturesFile,
  type FlowId,
  type Finding,
  type Findings,
  type JudgedState,
  type JudgedTile,
  type Judgement,
  type JudgementArtifact,
  type QualityArtifact,
  type RunQuality,
  type FlowPath,
  type FlowQuantiles,
  type FlowRecord,
  type JobStatus,
  type LeafDef,
  type LeafQuantiles,
  type LeafScope,
  type LeafValue,
  type LoadedScores,
  type Operator,
  type Overlay,
  type OverlayPriority,
  type PathStep,
  type PathTiming,
  type QualifiedLeafId,
  type QueueJob,
  type ScoredFamily,
  type ScoredLeaf,
  type ScoredSubject,
  type ScoresFile,
  type ScreenshotFile,
  type SetScoresFile,
  type SetSuggestion,
  type SetViewports,
  type SnapshotSummary,
  type StaleReason,
  type SuggestionStatus,
  type UnreadableCrawlSet,
  type ViewportClass,
  type Walkthrough,
  type WalkthroughsFile,
} from "@ariadne/read";

/** A snapshot's graph, as loadGraph returns it (C11). */
export type SnapshotGraph = ReturnType<AvailableReadApi["loadGraph"]>;

/** The read-library version this facade was written against (READ_API_VERSION in src/read/index.ts). */
const EXPECTED_READ_API_VERSION = 1;

/**
 * Throws unless `lib` is the read library this facade was written against. It is given the whole
 * module namespace, so the bundle keeps the library's export table (READ_API_VERSION among it),
 * which is what ui/scripts/check-trace.mjs finds in the server chunks.
 */
function checkReadLibrary(lib: Readonly<Record<string, unknown>>): void {
  if (lib.READ_API_VERSION !== EXPECTED_READ_API_VERSION) {
    throw new Error(`ui/lib/read.ts expects read library version ${EXPECTED_READ_API_VERSION}, got ${String(lib.READ_API_VERSION)}`);
  }
}
checkReadLibrary(readLibrary);

/** The read API over the environment's roots (src/paths.ts). */
export function readApi(): AvailableReadApi {
  return readLibrary.createReadApi();
}

/** Every crawl set under the runs root, newest first, with its members and badge facts (C11 listCrawlSets). */
export function listCrawlSets(): CrawlSetListing[] {
  return readApi().listCrawlSets();
}

/** The crawl sets and the snapshots outside them, each run directory read once (listRuns, additive to C11). */
export function listRuns(): { sets: CrawlSetListing[]; others: SnapshotSummary[] } {
  return readApi().listRuns();
}

/** Snapshot `id`'s graph; NotFoundError for a malformed or unknown id (C11 loadGraph). */
export function loadGraph(id: string): SnapshotGraph {
  return readApi().loadGraph(id);
}

/** Every v2 snapshot under the runs root, newest first (C11 listSnapshots). */
export function listSnapshots(): SnapshotSummary[] {
  return readApi().listSnapshots();
}

/** Every curves version (ARIADNE_HOME/curves and ARIADNE_CURVES_REPO), with which one is current (C11 listCurves). */
export function listCurves(): { name: string; current: boolean }[] {
  return readApi().listCurves();
}

/**
 * A state's screenshot bytes and media type (loadScreenshot, additive to C11; ui-state-detail): resolved
 * by screenshotPath() and read through the descriptor-verified reader. NotFoundError for anything odd.
 */
export function loadScreenshot(snapshotId: string, stateId: string): ScreenshotFile {
  return readApi().loadScreenshot(snapshotId, stateId);
}

/** A snapshot's scores, scored at read time under `curves` ('current' by default; C11 loadScores). */
export function loadScores(id: string, o?: { curves?: CurvesSelection }): LoadedScores {
  return readApi().loadScores(id, o);
}

/**
 * Within-set quantiles of crawl set `setId`'s members of `viewportClass` at `scope` (leafQuantiles,
 * additive to C11, ui-states-table): the States table's "relative" colour.
 */
export function leafQuantiles(setId: string, o: { viewportClass: ViewportClass; scope: "fold" | "page" }): LeafQuantiles {
  return readApi().leafQuantiles(setId, o);
}

/**
 * Within-set quantiles of every flow of crawl set `setId`'s members of `viewportClass` (flowQuantiles,
 * additive to C11, ui-flows): the Flows table's "relative" colour, engine B's seconds included under
 * ENGINE_B_SECONDS_KEY (ui-engine-ab).
 */
export function flowQuantiles(setId: string, o: { viewportClass: ViewportClass }): FlowQuantiles {
  return readApi().flowQuantiles(setId, o);
}

/** A crawl set's target, role and viewport rows from set.json only (loadSetViewports, additive to C11). */
export function loadSetViewports(setId: string): SetViewports {
  return readApi().loadSetViewports(setId);
}

/**
 * For state `stateId` of member `snapshotId`, the sorted state ids with the same same-route key in each
 * OTHER readable member of crawl set `setId` ([] for none; C11 sameRoute, ui-viewport-switcher).
 */
export function sameRoute(setId: string, snapshotId: string, stateId: string): Record<string, string[]> {
  return readApi().sameRoute(setId, snapshotId, stateId);
}

/**
 * A snapshot's features.json (C11 loadFeatures, C7), or null when it has none yet. NotFoundError for a
 * malformed or unknown id; UnsupportedFeaturesError for another featuresVersion (ui-app-overview).
 */
export function loadFeatures(id: string): FeaturesFile | null {
  return readApi().loadFeatures(id);
}

/**
 * A snapshot's walkthroughs.json (C11 loadWalkthroughs, C7), or null when it has none (only flows-mode and
 * --flows-first crawls write one). NotFoundError for a malformed or unknown id; UnsupportedWalkthroughsError
 * for another walkthroughsVersion or a file that is not a WalkthroughsFile (ui-features-view).
 */
export function loadWalkthroughs(id: string): WalkthroughsFile | null {
  return readApi().loadWalkthroughs(id);
}

/**
 * Crawl set `setId`'s flow suggestions (C11 loadSuggestions, C6; ui-suggestions-panel): deduped by id across
 * its members with the viewports that found each, the status from the target overlay ('new' when it has
 * none), ordered by score (descending), then firstSeenAt, then id. NotFoundError for a malformed or unknown set id; another
 * error for an overlay that is refused or fails validation. Read-only.
 */
export function loadSuggestions(setId: string): SetSuggestion[] {
  return readApi().loadSuggestions(setId);
}

/**
 * A crawl set's scores-set.json (C11 loadSetScores, C2): featureCompleteness and the member list.
 * NoScoresError when the set was never measured as a set (ui-app-overview).
 */
export function loadSetScores(setId: string): SetScoresFile {
  return readApi().loadSetScores(setId);
}

/**
 * The run queue (C11 loadQueue, ui-crawl-progress): running first, then queued in FIFO order, then
 * finished ones, newest first; jobs[i] is status[i]'s QueueJob. Read-only.
 */
export function loadQueue(): { jobs: QueueJob[]; status: JobStatus[] } {
  return readApi().loadQueue();
}

/** One member's live progress from its checkpoint (C11 loadProgress); null when it has none. `runDir` is a snapshot id. */
export function loadProgress(runDir: string): JobStatus["progress"] {
  return readApi().loadProgress(runDir);
}

/**
 * The uncommitted overlay of `target` (C11 loadOverlay, C6; ui-priorities-editor), or null when it has
 * none. NotFoundError for a target that is not a slug or an overlay that resolves outside ARIADNE_HOME;
 * UnsupportedOverlayError for another overlayVersion; another error for a file that fails validation.
 */
export function loadOverlay(target: string): Overlay | null {
  return readApi().loadOverlay(target);
}

/** The stored findings and judgement for one snapshot. */
export function loadRunQuality(id: string) {
  return readApi().loadRunQuality(id);
}
