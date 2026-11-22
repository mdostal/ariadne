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
//   curvesReaderIn (scores.ts), loadFeaturesIn (artifacts.ts). They
//   are imported from their own modules and never re-exported here, so the UI server, which imports
//   only this file, cannot reach them.
// - Every id, name or path a caller passes is checked by its validator in validate.ts, every file
//   path is built with resolveIn(), and every file is read through openIn(), which checks the
//   descriptor it opened. Nothing below the runs root is reached through a symlink. A refusal is a
//   NotFoundError, whatever the reason.
// - Every call reads the files again. The one cache is loadScores' scored result, keyed by the
//   content of scores.json and the curves version (src/read/scores.ts), so it can never be out of date.
import { readdirSync } from 'node:fs';
import type { CoverageCounts, SetScoresFile, StaleReason } from '../measure/scores.ts';
import { stateCoverage } from '../measure/scores.ts';
import type { CrawlMode, Graph, SnapshotMeta, ViewportClass } from '../model.ts';
import type { CrawlSetManifest } from '../crawl/crawl-set-types.ts';
import { ariadneHome, curvesRepoDir, PathEscapeError, runsRoot } from '../paths.ts';
import type { JobStatus } from '../jobs.ts';
import type { FeaturesFile } from '../measure/features.ts';
import { loadFeaturesIn } from './artifacts.ts';
import { parseCheckpointGraph, parseGraphJson } from './graph-json.ts';
import { listJobsIn, loadJobIn } from './queue.ts';
import { curvesReaderIn, loadScoresIn, type LoadedScores } from './scores.ts';
import { isFileIn, isScreenshotPath, isSnapshotId, isStateId, NotFoundError, readTextIn, resolveIn } from './validate.ts';
import type { CurvesFile, CurvesSelection } from '../measure/curves.ts';
import type { ScoredSnapshot } from '../measure/tree.ts';

export { rankStates, UnsupportedScoresError, type RankedState } from './scores.ts';
export { isCurvesName, isJobId, isScreenshotPath, isSnapshotId, isStateId, isTargetSlug, JOB_ID_RE, NotFoundError } from './validate.ts';
export { CorruptJobError } from './queue.ts';
export { UnsupportedFeaturesError } from './artifacts.ts';
export type { CliEnvelope, JobErrorCode, JobKind, JobStatus } from '../jobs.ts';
export type { LoadedScores } from './scores.ts';
export type { Anchor, AnchorKey, CurvesFile, CurvesSelection } from '../measure/curves.ts';
export type { FamilyReason, ScoredFamily, ScoredLeaf, ScoredSnapshot, ScoredSubject } from '../measure/tree.ts';
export type { Feature, FeatureId, FeaturesFile } from '../measure/features.ts';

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
// replaces its alias here with an import of the real type (FeaturesFile: feature-inventory).
type WalkthroughsFile = unknown;
type Suggestion = unknown;
type Overlay = unknown;
type QueueJob = unknown;
/** CrawlSetManifest['status'] (C10), from the crawl set's pure type module. */
type CrawlSetStatus = CrawlSetManifest['status'];

/**
 * The whole read API, as C11 pins it. createReadApi() returns the part that exists today
 * (AvailableReadApi); a story that implements a function adds its name there.
 */
export interface ReadApi {
  listCrawlSets(): CrawlSetSummary[];
  listSnapshots(): SnapshotSummary[];
  loadGraph(id: string): Graph;
  loadScores(id: string, o?: { curves?: CurvesSelection }): ScoredSnapshot & { stale: StaleReason | null };
  loadSetScores(setId: string): SetScoresFile;
  loadFeatures(id: string): FeaturesFile | null;
  loadWalkthroughs(id: string): WalkthroughsFile | null;
  loadSuggestions(setId: string): (Suggestion & { status: 'new' | 'accepted' | 'rejected'; viewports: string[] })[];
  loadOverlay(target: string): Overlay | null;
  loadQueue(): { jobs: QueueJob[]; status: JobStatus[] };
  loadJob(id: string): JobStatus | null;
  listJobs(o?: { active?: boolean }): JobStatus[];
  loadProgress(runDir: string): JobStatus['progress'];
  listCurves(): { name: string; current: boolean }[];
  loadCurves(name: string): CurvesFile;
  /** Throws for anything that resolves outside the runs root. */
  screenshotPath(snapshotId: string, stateId: string): string;
  sameRoute(setId: string, snapshotId: string, stateId: string): Record<string, string[]>;
}

export interface CrawlSetSummary {
  id: string;
  target: string;
  role: string;
  mode: CrawlMode;
  createdAt: string;
  status: CrawlSetStatus;
  /** An active job targets it. */
  running: boolean;
  members: SnapshotSummary[];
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
  coverage: CoverageCounts;
  /** Always 0 for now: ui-crawl-sets-list fills it from CheckpointV2.chunk.completed. */
  chunksCompleted: number;
  /** `stale` is always null for now: ui-crawl-sets-list fills it (src/read/sets.ts) from the C2 staleness check. */
  scores: { present: boolean; stale: StaleReason | null };
}

/** The ReadApi functions that exist today. */
export type AvailableReadApi = Pick<ReadApi,
  'listSnapshots' | 'loadGraph' | 'screenshotPath' | 'loadJob' | 'listJobs' | 'loadScores' | 'listCurves' | 'loadCurves'
  | 'loadFeatures'>;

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

/** A short form of a caller's value for an error message. The value can be anything, so it is never converted. */
function shown(v: unknown): string {
  return typeof v === 'string' ? JSON.stringify(v.slice(0, 80)) : `(a ${v === null ? 'null' : typeof v})`;
}

/**
 * The graph of the run directory `id`: graph.json when there is one, else checkpoint.json's graph
 * (a crawl writes graph.json only when it finishes or stops, so a resumed crawl shows its last
 * finished graph until it stops again). Throws NotFoundError for an id that is malformed or
 * unknown, or whose directory or graph file is a symlink or resolves outside the runs root, and
 * the reader's own error for another schemaVersion or a corrupt file.
 */
function readRunGraph(root: string, id: string): Graph {
  if (!isSnapshotId(id)) throw new NotFoundError(`No snapshot ${shown(id)}`);
  try {
    const finished = readTextIn(root, id, 'graph.json');
    if (finished !== null) return parseGraphJson(finished);
    const running = readTextIn(root, id, 'checkpoint.json');
    if (running !== null) return parseCheckpointGraph(running);
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No snapshot ${shown(id)}`);
    throw e;
  }
  throw new NotFoundError(`No snapshot ${shown(id)}`);
}

function summarize(root: string, id: string, g: Graph): SnapshotSummary {
  const coverage: CoverageCounts = { complete: 0, partial: 0, unexplored: 0 };
  for (const s of g.states) coverage[stateCoverage(s)]++;
  let scoresPresent = false;
  try {
    scoresPresent = isFileIn(root, id, 'scores.json');
  } catch {
    // scores.json is a symlink or resolves outside the runs root: not ours, so not present.
  }
  const s = g.snapshot;
  return {
    id,
    target: s.target,
    role: s.role,
    viewportName: s.viewport.name,
    viewportClass: s.viewport.class,
    crawlSet: s.crawlSet,
    status: s.status,
    states: g.states.length,
    edges: g.edges.length,
    coverage,
    chunksCompleted: 0,
    scores: { present: scoresPresent, stale: null },
  };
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
    let names: string[];
    try {
      names = readdirSync(root);
    } catch {
      return [];
    }
    const found: { startedAt: number; summary: SnapshotSummary }[] = [];
    for (const name of names) {
      try {
        const g = readRunGraph(root, name);
        found.push({ startedAt: Date.parse(g.snapshot.startedAt) || 0, summary: summarize(root, name, g) });
      } catch {
        // Not a readable v2 snapshot of this runs root: skipped.
      }
    }
    found.sort((a, b) => b.startedAt - a.startedAt || (a.summary.id < b.summary.id ? -1 : 1));
    return found.map((f) => f.summary);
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
    const state = loadGraph(snapshotId).states.find((s) => s.id === stateId);
    if (!state) throw new NotFoundError(`No state ${shown(stateId)} in snapshot ${shown(snapshotId)}`);
    const refused = (): NotFoundError => new NotFoundError(`No screenshot for state ${stateId} in snapshot ${snapshotId}`);
    const stored = state.screenshot?.path;
    if (!isScreenshotPath(stored)) throw refused();
    try {
      if (isFileIn(root, snapshotId, stored)) return resolveIn(root, snapshotId, stored);
    } catch (e) {
      if (!(e instanceof PathEscapeError)) throw e;
    }
    throw refused();
  }

  /** The status of job `id` (ARIADNE_HOME/jobs/<id>.json), or null for a malformed, unknown or symlinked id (src/read/queue.ts). */
  function loadJob(id: string): JobStatus | null {
    return loadJobIn(roots.home, id);
  }

  /** Every job, in queue order; `active` keeps queued and running ones (src/read/queue.ts). */
  function listJobs(o?: { active?: boolean }): JobStatus[] {
    return listJobsIn(roots.home, o);
  }

  /** Read per call, so a symlink swapped in for ARIADNE_HOME/curves later is still refused. */
  const curves = () => curvesReaderIn(roots.home, roots.curvesRepo);

  /**
   * scores.json of snapshot `id`, scored at read time under the curves `o.curves` selects ('current'
   * by default; while the pointer is null that is no curves, so every leaf is uncalibrated), with
   * its staleness against graph.json. Throws NotFoundError for a malformed or unknown id or curves
   * name, a snapshot with no scores.json, or a file or directory outside its root (src/read/scores.ts).
   */
  function loadScores(id: string, o?: { curves?: CurvesSelection }): LoadedScores {
    return loadScoresIn(root, curves(), id, o);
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

  return { listSnapshots, loadGraph, screenshotPath, loadJob, listJobs, loadScores, listCurves, loadCurves, loadFeatures };
}
