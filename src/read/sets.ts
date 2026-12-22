// Crawl sets on disk: <runs root>/sets/<setId>/set.json (C10, D9). The set runner
// (src/crawl/crawl-set.ts) and the read library share this reader. Pure: paths, the descriptor-checked
// reader in ./validate.ts and node builtins only, never Playwright or node:sqlite.
//
// ui-crawl-sets-list adds the read side the UI's home view needs: listCrawlSetsIn (C11 listCrawlSets),
// summarizeSnapshot (SnapshotSummary with coverage, chunksCompleted and scores {present, stale}) and
// readRun (a run directory's graph). createReadApi() in ./index.ts calls them with its roots; none of
// them is re-exported from there, because they take a root.
//
// ui-viewport-switcher adds sameRouteIn (C11 sameRoute): which states of the set's other members share
// a state's same-route key. The key and the index builder are imported from src/measure/same-route.ts,
// never restated, so this and scores-set.json's sameRoute agree by construction.
import { readdirSync } from 'node:fs';
import { ConfigError, MAX_VIEWPORT_PX } from '../config.ts';
import {
  CRAWL_SET_MEMBER_STATUSES, CRAWL_SET_STATUSES, isSetId, type CrawlSetManifest,
} from '../crawl/crawl-set-types.ts';
import { coverageCounts, stateCoverage } from '../measure/coverage.ts';
import { buildSameRoute, type SameRouteMember } from '../measure/same-route.ts';
import { setScoresFileError, type SetScoresFile } from '../measure/scores.ts';
import type { Graph, SnapshotMeta, ViewportClass } from '../model.ts';
import { isSlug, PathEscapeError } from '../paths.ts';
import { parseCheckpointGraph, parseGraphJson } from './graph-json.ts';
import type { CrawlSetListing, CrawlSetSummary, CrawlSetViewport, SnapshotSummary } from './index.ts';
import { activeSetIdsIn } from './queue.ts';
import {
  fieldsStaleness, LruCache, openFileIn, overlayFlowsIn, settled, sha256, stalenessFieldsOf, type OpenedFile, type OverlayFlowsOf, type StalenessFields,
} from './scores.ts';
import {
  CHECKPOINT_HEAD_BYTES, isCheckpointV2Head, isSnapshotId, isStateId, NotFoundError, readBytesIn, readPrefixIn, readTextIn, resolveIn,
} from './validate.ts';

/**
 * The one coverage rule (unexplored = !explored; partial = explored && (actionsCapped > 0 ||
 * depthCapped); complete otherwise). Declared once, in src/measure/coverage.ts (coverage-flags), and
 * re-exported here so the read side and measure never disagree.
 */
export { stateCoverage };

/** <runs root>/sets/<setId>, confined to the runs root. Throws ConfigError for anything that is not a set id. */
export function setDirFor(root: string, setId: string): string {
  if (!isSetId(setId)) throw new ConfigError(`Invalid crawl set id ${JSON.stringify(String(setId).slice(0, 80))}`);
  return resolveIn(root, 'sets', setId);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSize = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_VIEWPORT_PX;

/** Why `m` is not a CrawlSetManifest for `setId`, or null when it is one. */
export function crawlSetManifestError(m: unknown, setId: string): string | null {
  if (!isObj(m)) return 'not an object';
  if (m.setVersion !== 1) return `setVersion ${JSON.stringify(m.setVersion)}`;
  if (m.id !== setId) return `its id is ${JSON.stringify(m.id)}`;
  if (!isSlug(m.target) || !isSlug(m.role)) return 'target and role must be slugs';
  if (!['bounded', 'full', 'flows'].includes(m.mode as string)) return `mode ${JSON.stringify(m.mode)}`;
  if (typeof m.configPath !== 'string' || typeof m.configHash !== 'string' || typeof m.createdAt !== 'string') return 'configPath, configHash and createdAt must be strings';
  if (!CRAWL_SET_STATUSES.includes(m.status as CrawlSetManifest['status'])) return `status ${JSON.stringify(m.status)}`;
  if (m.breakpoints !== null && !isObj(m.breakpoints)) return 'breakpoints must be null or an object';
  if (!Array.isArray(m.viewports) || !Array.isArray(m.members) || m.viewports.length === 0 || m.members.length !== m.viewports.length) {
    return 'viewports and members do not match';
  }
  const names = new Set<string>();
  for (const [i, v] of (m.viewports as unknown[]).entries()) {
    if (!isObj(v) || !isSlug(v.name)) return `viewport ${i} has no slug name`;
    if (names.has(v.name)) return `viewport ${JSON.stringify(v.name)} is listed twice`;
    names.add(v.name);
    if (!isSize(v.width) || !isSize(v.height)) return `viewport ${JSON.stringify(v.name)} must be 1-${MAX_VIEWPORT_PX} px wide and high`;
    for (const k of ['isMobile', 'hasTouch'] as const) if (v[k] !== undefined && typeof v[k] !== 'boolean') return `viewport ${JSON.stringify(v.name)}: ${k} must be true or false`;
    if (!['desktop', 'tablet', 'mobile', 'custom'].includes(v.class as string)) return `viewport ${JSON.stringify(v.name)} has class ${JSON.stringify(v.class)}`;
    if (!['preset', 'custom', 'auto'].includes(v.source as string)) return `viewport ${JSON.stringify(v.name)} has source ${JSON.stringify(v.source)}`;
  }
  for (const [i, mem] of (m.members as unknown[]).entries()) {
    const vp = (m.viewports as { name: string }[])[i];
    if (!isObj(mem) || mem.viewportName !== vp.name) return `member ${i} is not viewport ${JSON.stringify(vp.name)}`;
    if (mem.snapshotId !== null && !isSnapshotId(mem.snapshotId)) return `member ${i} has snapshot id ${JSON.stringify(mem.snapshotId)}`;
    if (mem.runDir !== null && typeof mem.runDir !== 'string') return `member ${i} has runDir ${JSON.stringify(mem.runDir)}`;
    if (!CRAWL_SET_MEMBER_STATUSES.includes(mem.status as CrawlSetManifest['members'][number]['status'])) return `member ${i} has status ${JSON.stringify(mem.status)}`;
    if (mem.note !== undefined && typeof mem.note !== 'string') return `member ${i} has a note that is not a string`;
  }
  return null;
}

/**
 * Reads and checks set.json for `setId` under the runs root `root`, through the descriptor-checked
 * reader (no symlink below the root). A missing, unreadable or malformed file is a ConfigError that
 * names the path.
 */
export function readCrawlSetManifest(root: string, setId: string): CrawlSetManifest {
  setDirFor(root, setId); // refuses anything that is not a set id
  const file = resolveIn(root, 'sets', setId, 'set.json');
  const text = readTextIn(root, 'sets', setId, 'set.json');
  if (text === null) throw new ConfigError(`No crawl set ${setId} (no ${file})`);
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${file} is not a crawl set manifest: ${(e as Error).message}`);
  }
  const why = crawlSetManifestError(m, setId);
  if (why !== null) throw new ConfigError(`${file} is not a crawl set manifest: ${why}`);
  return m as CrawlSetManifest;
}

// ---------- run directories and snapshot summaries (ui-crawl-sets-list) ----------

/** A short form of a caller's value for an error message. The value can be anything, so it is never converted. */
function shown(v: unknown): string {
  return typeof v === 'string' ? JSON.stringify(v.slice(0, 80)) : `(a ${v === null ? 'null' : typeof v})`;
}

/** A run directory's graph, with the bytes it came from. */
export interface RunRead {
  graph: Graph;
  /** The graph.json bytes; null when the graph came from checkpoint.json (a crawl that has not stopped yet). */
  graphBytes: Buffer | null;
  /** The checkpoint.json text when the graph came from it; undefined when it was not read. */
  checkpointText?: string;
}

/**
 * The graph of the run directory `id` under `root`: graph.json when there is one, else
 * checkpoint.json's graph (a crawl writes graph.json only when it finishes or stops, so a resumed
 * crawl shows its last finished graph until it stops again). Throws NotFoundError for an id that is
 * malformed or unknown, or whose directory or graph file is a symlink or resolves outside the runs
 * root, and the reader's own error for another schemaVersion or a corrupt file.
 */
export function readRun(root: string, id: string): RunRead {
  if (!isSnapshotId(id)) throw new NotFoundError(`No snapshot ${shown(id)}`);
  try {
    const bytes = readBytesIn(root, id, 'graph.json');
    if (bytes !== null) return { graph: parseGraphJson(bytes.toString('utf8')), graphBytes: bytes };
    const checkpointText = readTextIn(root, id, 'checkpoint.json');
    if (checkpointText !== null) return { graph: parseCheckpointGraph(checkpointText), graphBytes: null, checkpointText };
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No snapshot ${shown(id)}`);
    throw e;
  }
  throw new NotFoundError(`No snapshot ${shown(id)}`);
}

/** How much of a finished snapshot's checkpoint.json is read to learn whether it is a CheckpointV2 (declared in validate.ts). */
export { CHECKPOINT_HEAD_BYTES };

/**
 * The checkpoint.json text a finished snapshot (one with graph.json) needs for chunksCompleted, or
 * null. Only its first CHECKPOINT_HEAD_BYTES are read unless they open with `"checkpointVersion": 2`
 * as the first key, the order C9 declares CheckpointV2 in and its writer keeps; the crawler's v1
 * checkpoint (the whole graph, no version) is never read past that head. A checkpoint.json that is a
 * symlink or resolves outside the runs root counts as absent.
 */
function finishedCheckpointText(root: string, id: string): string | null {
  try {
    const head = readPrefixIn(root, CHECKPOINT_HEAD_BYTES, id, 'checkpoint.json');
    if (head === null || !isCheckpointV2Head(head)) return null;
    return readTextIn(root, id, 'checkpoint.json');
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
}

/**
 * CheckpointV2.chunk.completed (C9: the one chunk counter, per member snapshot) from checkpoint.json's
 * text; 0 for no checkpoint, the crawler's v1 checkpoint (no checkpointVersion), a corrupt file, or a
 * count that is not a whole number. The substring test skips parsing a v1 checkpoint, which holds the
 * whole graph.
 */
export function chunksCompletedOf(checkpointText: string | null | undefined): number {
  if (!checkpointText || !checkpointText.includes('"checkpointVersion"')) return 0;
  try {
    const cp = JSON.parse(checkpointText) as { checkpointVersion?: unknown; chunk?: { completed?: unknown } } | null;
    const n = cp?.checkpointVersion === 2 ? cp.chunk?.completed : undefined;
    return Number.isSafeInteger(n) && (n as number) >= 0 ? (n as number) : 0;
  } catch {
    return 0;
  }
}

const VIEWPORT_CLASSES: readonly ViewportClass[] = ['desktop', 'tablet', 'mobile', 'custom'];
const SNAPSHOT_STATUSES: readonly SnapshotMeta['status'][] = ['running', 'complete', 'budget-exhausted', 'interrupted'];

/** Thrown for a graph whose snapshot fields are not what a SnapshotSummary shows (a hand-edited or damaged file). */
export class UnreadableSnapshotError extends Error {}

/** A summary plus the content hashes listCrawlSetsIn compares with scores-set.json. */
export interface SummarizedRun {
  summary: SnapshotSummary;
  /** snapshot.startedAt in ms (0 when it is not a time), for the newest-first order of listSnapshots. */
  startedAt: number;
  /** sha256 of graph.json; null while the snapshot has only a checkpoint. */
  graphHash: string | null;
  /** sha256 of scores.json; null when there is none. */
  scoresHash: string | null;
}

/**
 * A run file as a summary reads it: opened once through openIn() and stamped on its descriptor (see
 * src/read/scores.ts, t-048), null when absent, 'refused' when it is a symlink or resolves outside the
 * runs root.
 */
type RunFile = OpenedFile | null | 'refused';

function openRunFile(root: string, id: string, name: string): RunFile {
  try {
    return openFileIn(root, id, name);
  } catch (e) {
    if (e instanceof PathEscapeError) return 'refused';
    throw e;
  }
}

const opened = (f: RunFile): OpenedFile | null => (f === null || f === 'refused' ? null : f);

/** The checkpoint.json text a finished snapshot needs for chunksCompleted (finishedCheckpointText's rule), from an opened file. */
function finishedCheckpointTextOf(f: RunFile): string | null {
  const cp = opened(f);
  if (cp === null || !isCheckpointV2Head(cp.prefix(CHECKPOINT_HEAD_BYTES))) return null;
  return cp.bytes().toString('utf8');
}

/**
 * What a listing keeps of one run directory across calls: its summary with the staleness left out,
 * and what staleness is judged from, so each call judges it again (the overlay can change without
 * any of the run's files changing) without reading a file.
 */
interface KeptRun {
  base: SummarizedRun;
  scoresPresent: boolean;
  /** The staleness fields of scores.json; null when there is none or it cannot be read as one. */
  fields: StalenessFields | null;
  /** graph.json's hash and snapshot.target; null while the graph comes from checkpoint.json. */
  graph: { hash: string; target: string } | null;
}

/**
 * The parts of a summary of run directory `id`, from `run` (its graph), the hash of its graph.json
 * bytes, its scores.json and the checkpoint text (see summarizeRun).
 */
function keptRun(id: string, run: RunRead, graphHash: string | null, scoresFile: RunFile, checkpointText: string | null | undefined): KeptRun {
  const g = run.graph;
  const s = g.snapshot as Partial<SnapshotMeta> | undefined;
  const vp = s?.viewport as Partial<SnapshotMeta['viewport']> | undefined;
  if (!s || typeof s.target !== 'string' || typeof s.role !== 'string' || !vp || typeof vp !== 'object'
    || typeof vp.name !== 'string' || !VIEWPORT_CLASSES.includes(vp.class as ViewportClass)
    || !SNAPSHOT_STATUSES.includes(s.status as SnapshotMeta['status']) || !Array.isArray(g.states) || !Array.isArray(g.edges)) {
    throw new UnreadableSnapshotError(`Snapshot ${shown(id)} has a graph this summary cannot show`);
  }
  const scores = opened(scoresFile);
  const summary: SnapshotSummary = {
    id,
    target: s.target,
    role: s.role,
    viewportName: vp.name,
    viewportClass: vp.class as ViewportClass,
    crawlSet: typeof s.crawlSet === 'string' ? s.crawlSet : null,
    status: s.status as SnapshotMeta['status'],
    states: g.states.length,
    edges: g.edges.length,
    coverage: coverageCounts(g.states),
    chunksCompleted: chunksCompletedOf(checkpointText),
    scores: { present: scores !== null, stale: null },
  };
  return {
    base: { summary, startedAt: Date.parse(String(s.startedAt)) || 0, graphHash, scoresHash: scores === null ? null : scores.hash() },
    scoresPresent: scores !== null,
    fields: scores === null ? null : stalenessFieldsOf(scores),
    graph: graphHash === null ? null : { hash: graphHash, target: s.target },
  };
}

/** A kept run as a SummarizedRun, its staleness judged now under `overlayOf`; a fresh object each call. */
function withStale(k: KeptRun, overlayOf?: OverlayFlowsOf): SummarizedRun {
  const { graph } = k;
  const stale = k.fields === null ? null : fieldsStaleness(k.fields, graph === null ? null : { hash: graph.hash, target: () => graph.target }, overlayOf);
  const summary = { ...k.base.summary, coverage: { ...k.base.summary.coverage }, scores: { present: k.scoresPresent, stale } };
  return { ...k.base, summary };
}

/**
 * The SnapshotSummary of run directory `id` under `root`, from `run` (readRun's result): coverage by
 * the one rule, chunksCompleted from a CheckpointV2, and scores.present / scores.stale from scores.json
 * and the C2 staleness check against graph.json's bytes. graph-json.ts checks only schemaVersion, so
 * the snapshot fields a summary carries are checked here: a non-string target, role or viewport name,
 * an unknown viewport class or status, or states/edges that are not lists throw
 * UnreadableSnapshotError, and listings skip that snapshot rather than hand the UI a value it cannot
 * render. A scores.json or checkpoint.json that is a symlink or resolves outside the runs root counts
 * as absent. Listings do not call it: they keep each run's summary across calls (summarized()).
 */
export function summarizeRun(root: string, id: string, run: RunRead, overlayOf?: OverlayFlowsOf): SummarizedRun {
  const scores = openRunFile(root, id, 'scores.json');
  try {
    const checkpointText = run.checkpointText !== undefined ? run.checkpointText : finishedCheckpointText(root, id);
    return withStale(keptRun(id, run, run.graphBytes === null ? null : sha256(run.graphBytes), scores, checkpointText), overlayOf);
  } finally {
    opened(scores)?.close();
  }
}

/** How many run directories' summaries are kept across listing calls (a flayr-sized runs root has a few hundred). */
export const RUN_SUMMARIES_MAX = 512;

/** A kept summary, the stamps of the three files it was read from, and whether those stamps may be trusted. */
interface KeptEntry {
  stamps: string;
  trusted: boolean;
  run: KeptRun | null;
}

/**
 * Kept run summaries by run directory (t-048: summarizeRun's result cached across calls). An entry is
 * used only while graph.json, scores.json and checkpoint.json all keep the stamps (fstat on the
 * descriptor openIn() returned) they had when it was made, and those stamps are settled (src/read/
 * scores.ts); a change to any of the three drops that run's entry and no other. null entries are runs
 * that cannot be summarised (no graph, another schemaVersion, corrupt, refused). A file-system error is
 * never kept. Bounded. @internal Exported for tests.
 */
export const runSummaries = new LruCache<string, KeptEntry>(RUN_SUMMARIES_MAX);

/** Whether `e` is a file-system error (EIO and the like), which says nothing lasting about the files. */
const isSystemError = (e: unknown): boolean => {
  const x = e as NodeJS.ErrnoException | null;
  return typeof x?.errno === 'number' || (typeof x?.code === 'string' && /^E[A-Z0-9]+$/.test(x.code));
};

/**
 * The kept summary of run directory `id`, from the cache when its three files' stamps are unchanged
 * (then no file is read past its stamp, nothing is parsed and nothing is hashed), else read and
 * summarised again from the descriptors just stamped. null: not a readable, summarisable v2 snapshot
 * of this runs root (see readRun and summarizeRun for the rules, which are the same).
 */
function keptSummary(root: string, id: string): KeptRun | null {
  if (!isSnapshotId(id)) return null;
  const files: RunFile[] = [];
  try {
    for (const name of ['graph.json', 'scores.json', 'checkpoint.json']) files.push(openRunFile(root, id, name));
    const [graph, scores, checkpoint] = files;
    const stamps = files.map((f) => (f === null ? '-' : f === 'refused' ? 'refused' : f.stamp.key)).join('|');
    const trusted = files.every((f) => opened(f) === null || settled((f as OpenedFile).stamp, (f as OpenedFile).openedAtNs));
    const where = JSON.stringify([root, id]);
    const hit = runSummaries.get(where);
    if (hit !== undefined && hit.trusted && hit.stamps === stamps) return hit.run;
    let run: KeptRun | null = null;
    try {
      // readRun's rule: graph.json when there is one, else checkpoint.json's graph; a refused graph file is not found.
      const g = opened(graph);
      const cp = opened(checkpoint);
      if (g !== null) {
        const { bytes, hash } = g.read();
        run = keptRun(id, { graph: parseGraphJson(bytes.toString('utf8')), graphBytes: bytes }, hash, scores, finishedCheckpointTextOf(checkpoint));
      } else if (graph === null && cp !== null) {
        const checkpointText = cp.bytes().toString('utf8');
        run = keptRun(id, { graph: parseCheckpointGraph(checkpointText), graphBytes: null, checkpointText }, null, scores, checkpointText);
      }
    } catch (e) {
      if (isSystemError(e)) return null; // not kept: the next listing tries again
      run = null; // another schemaVersion, corrupt, or unsummarisable
    }
    runSummaries.set(where, { stamps, trusted, run });
    return run;
  } catch {
    return null; // a file could not be opened or stamped
  } finally {
    for (const f of files) opened(f)?.close();
  }
}

// ---------- crawl sets (C11 listCrawlSets) ----------

/** createdAt of a set whose set.json cannot be read, from the UTC stamp in its id (SET_ID_RE). */
function createdAtFromId(setId: string): string {
  const m = /-set-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(setId);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z` : '';
}

/**
 * Whether scores-set.json (C2 SetScoresFile) no longer matches the set's members: one of its member
 * entries names a snapshot that is not a readable member now, or whose graph.json or scores.json bytes
 * hash differently from what the set measure recorded. A scores-set.json that is not a SetScoresFile of
 * this set also counts (re-measuring the set rewrites it). No file, or one that is a symlink or resolves
 * outside the runs root, is not stale: the set was never measured as a set.
 */
function scoresSetStale(root: string, setId: string, members: Map<string, SummarizedRun>): boolean {
  let text: string | null;
  try {
    text = readTextIn(root, 'sets', setId, 'scores-set.json');
  } catch {
    return false;
  }
  if (text === null) return false;
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return true;
  }
  if (setScoresFileError(file) !== null) return true;
  const f = file as { setId: string; members: { snapshotId: string; scoresHash: string; graphHash: string }[] };
  if (f.setId !== setId) return true;
  return f.members.some((e) => {
    const m = members.get(e.snapshotId);
    return !m || m.graphHash !== e.graphHash || m.scoresHash !== e.scoresHash;
  });
}

/**
 * Each run directory summarised at most once per listing call, shared by the sets and the snapshot
 * list (listRunsIn). null: not a readable, summarisable v2 snapshot of this runs root. Across calls a
 * run's summary is kept in runSummaries while its files' stamps hold; its staleness is judged again on
 * every call.
 */
type RunCache = Map<string, SummarizedRun | null>;

/**
 * One listing call: its run cache and the overlay reader its staleness uses (overlayFlowsIn of
 * ARIADNE_HOME, so the list badges and loadScores judge a scores.json alike; flows-accept-cli).
 */
interface Listing { cache: RunCache; overlayOf?: OverlayFlowsOf }

function summarized(root: string, id: string, l: Listing): SummarizedRun | null {
  const { cache } = l;
  if (cache.has(id)) return cache.get(id) ?? null;
  const kept = keptSummary(root, id);
  const r = kept === null ? null : withStale(kept, l.overlayOf);
  cache.set(id, r);
  return r;
}

function summarizeSet(root: string, m: CrawlSetManifest, running: boolean, cache: Listing): CrawlSetSummary {
  const read = new Map<string, SummarizedRun>();
  for (const mem of m.members) {
    const id = mem.snapshotId;
    if (id === null || read.has(id)) continue;
    const r = summarized(root, id, cache);
    // The run directory is named after its snapshot; a graph of another crawl set is not this set's member.
    // A member with no readable graph has no summary: its viewport row says so.
    if (r && (r.summary.crawlSet === null || r.summary.crawlSet === m.id)) read.set(id, r);
  }
  const viewports: CrawlSetViewport[] = m.viewports.map((v, i) => {
    const mem = m.members[i];
    return {
      name: v.name, class: v.class, width: v.width, height: v.height, isMobile: v.isMobile === true, hasTouch: v.hasTouch === true,
      source: v.source, status: mem.status, snapshotId: mem.snapshotId,
    };
  });
  const members = [...read.values()].map((r) => r.summary);
  return {
    id: m.id, target: m.target, role: m.role, mode: m.mode, createdAt: m.createdAt, status: m.status, running, members,
    readable: true, viewports, scoresSetStale: scoresSetStale(root, m.id, read),
  };
}

function listCrawlSetsWith(root: string, home: string, cache: Listing): CrawlSetListing[] {
  let names: string[];
  try {
    names = readdirSync(resolveIn(root, 'sets'));
  } catch {
    return []; // no sets directory, or it resolves outside the runs root
  }
  const active = activeSetIdsIn(home);
  const out: CrawlSetListing[] = [];
  for (const name of names) {
    if (!isSetId(name)) continue;
    let m: CrawlSetManifest;
    try {
      m = readCrawlSetManifest(root, name);
    } catch (e) {
      if (e instanceof PathEscapeError) continue;
      out.push({ id: name, createdAt: createdAtFromId(name), running: active.has(name), readable: false });
      continue;
    }
    out.push(summarizeSet(root, m, active.has(m.id), cache));
  }
  const t = (s: CrawlSetListing): number => Date.parse(s.createdAt) || 0;
  out.sort((a, b) => t(b) - t(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

/**
 * C11 listCrawlSets over the runs root `root` and ARIADNE_HOME `home`: every set directory under
 * <root>/sets, newest first (createdAt, then id). For each: set.json's identity and status, `running`
 * (an active job's QueueJob names the set, activeSetIdsIn), one viewport row per manifest viewport, the
 * SnapshotSummary of every member whose graph can be read, and whether scores-set.json still matches.
 * A directory whose name is not a set id, or that is a symlink or resolves outside the runs root, is
 * skipped; a set whose set.json is missing or malformed is an UnreadableCrawlSet (id, createdAt from
 * the id, running), so one bad set never breaks the list. Reads every file again on each call; writes
 * nothing. @internal src/read/index.ts only (takes roots).
 */
export function listCrawlSetsIn(root: string, home: string): CrawlSetListing[] {
  return listCrawlSetsWith(root, home, { cache: new Map(), overlayOf: overlayFlowsIn(home) });
}

function listSnapshotsWith(root: string, cache: Listing): SummarizedRun[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const found: SummarizedRun[] = [];
  for (const name of names) {
    const r = summarized(root, name, cache);
    if (r) found.push(r);
  }
  found.sort((a, b) => b.startedAt - a.startedAt || (a.summary.id < b.summary.id ? -1 : 1));
  return found;
}

/**
 * C11 listSnapshots under `root`: every v2 snapshot, newest first (startedAt, then id). A directory is
 * skipped when its name is not a snapshot id, it has no graph, its graph has another schemaVersion,
 * cannot be read or has fields a summary cannot show, or it (or its graph file) is a symlink or
 * resolves outside the runs root. With `home` (ARIADNE_HOME), scores staleness also weighs the target
 * overlay's accepted flows, as loadScores does. @internal src/read/index.ts only (takes a root).
 */
export function listSnapshotsIn(root: string, home?: string): SnapshotSummary[] {
  return listSnapshotsWith(root, { cache: new Map(), overlayOf: home === undefined ? undefined : overlayFlowsIn(home) }).map((r) => r.summary);
}

/**
 * listCrawlSets and the snapshots outside every listed set's manifest, in one pass: each run
 * directory is read and summarised once and shared by both lists (the home view). `others` keeps
 * listSnapshots' order. @internal src/read/index.ts only (takes roots).
 */
export function listRunsIn(root: string, home: string): { sets: CrawlSetListing[]; others: SnapshotSummary[] } {
  const cache: Listing = { cache: new Map(), overlayOf: overlayFlowsIn(home) };
  const all = listSnapshotsWith(root, cache);
  const sets = listCrawlSetsWith(root, home, cache);
  const inSets = new Set<string>();
  for (const s of sets) if (s.readable) for (const v of s.viewports) if (v.snapshotId !== null) inSets.add(v.snapshotId);
  return { sets, others: all.map((r) => r.summary).filter((x) => !inSets.has(x.id)) };
}

// ---------- same route (C11 sameRoute, ui-viewport-switcher) ----------

/** The fields of a member's states the same-route index needs. */
type RouteStates = SameRouteMember['states'];

/** A crawled member as read for sameRoute: its graph file's bytes and how to get its states. */
interface RouteMemberRead {
  snapshotId: string;
  /** sha256 of graph.json; null while the member has only checkpoint.json (a crawl that has not stopped). */
  graphHash: string | null;
  /** The graph file's text, parsed only when the index has to be computed. */
  text: string;
  kind: 'graph' | 'checkpoint';
}

/**
 * Parsed member states, keyed by the content they were parsed from (`<kind>:<sha256>`), so an entry
 * can never be out of date (the rule of every src/read cache). Bounded: the oldest entry goes first.
 */
const ROUTE_CACHE_MAX = 16;
const routeCache = new Map<string, { id: unknown; crawlSet: unknown; states: RouteStates }>();

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** The id, crawl set and same-route fields of a member graph; states whose fields are not the C1 types are left out. */
function parsedRouteGraph(r: RouteMemberRead): { id: unknown; crawlSet: unknown; states: RouteStates } {
  const key = `${r.kind}:${r.graphHash ?? sha256(Buffer.from(r.text))}`;
  const hit = routeCache.get(key);
  if (hit) return hit;
  const g = r.kind === 'graph' ? parseGraphJson(r.text) : parseCheckpointGraph(r.text);
  const states: RouteStates = [];
  for (const s of Array.isArray(g.states) ? g.states : []) {
    if (typeof s !== 'object' || s === null || !isStateId(s.id) || typeof s.route !== 'string' || !isStrings(s.dialogs) || !isStrings(s.selectedTabs)) continue;
    states.push({ id: s.id, route: s.route, dialogs: s.dialogs, selectedTabs: s.selectedTabs });
  }
  const entry = { id: g.snapshot?.id, crawlSet: g.snapshot?.crawlSet, states };
  if (routeCache.size >= ROUTE_CACHE_MAX) routeCache.delete(routeCache.keys().next().value as string);
  routeCache.set(key, entry);
  return entry;
}

/**
 * A crawled member's graph file under `root`: graph.json, else checkpoint.json while its crawl runs.
 * null when it has neither, or when its run directory or graph file is a symlink or resolves outside
 * the runs root (the member is then left out).
 */
function readRouteMember(root: string, snapshotId: string): RouteMemberRead | null {
  try {
    const bytes = readBytesIn(root, snapshotId, 'graph.json');
    if (bytes !== null) return { snapshotId, graphHash: sha256(bytes), text: bytes.toString('utf8'), kind: 'graph' };
    const text = readTextIn(root, snapshotId, 'checkpoint.json');
    return text === null ? null : { snapshotId, graphHash: null, text, kind: 'checkpoint' };
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
}

/**
 * scores-set.json's sameRoute when it is current for `members`: the file is this set's SetScoresFile,
 * it lists exactly these members, every one of them has a graph.json, and every recorded graphHash is
 * the sha256 of that graph.json now. null otherwise (no file, a symlink, another set, malformed, or
 * stale), and the caller computes the index from the member graphs instead. State ids that are not
 * isStateId are dropped from the returned index.
 */
function currentSetIndex(root: string, setId: string, members: RouteMemberRead[]): SetScoresFile['sameRoute'] | null {
  let text: string | null;
  try {
    text = readTextIn(root, 'sets', setId, 'scores-set.json');
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
  if (text === null) return null;
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (setScoresFileError(file) !== null) return null;
  const f = file as SetScoresFile;
  if (f.setId !== setId || f.members.length !== members.length) return null;
  const hashes = new Map(f.members.map((m) => [m.snapshotId, m.graphHash]));
  if (!members.every((m) => m.graphHash !== null && hashes.get(m.snapshotId) === m.graphHash)) return null;
  // Defence in depth: the file is checked for shape, not for id syntax, so only state ids that pass
  // isStateId are handed on (the UI builds links from them).
  const index: SetScoresFile['sameRoute'] = {};
  for (const [key, bySnap] of Object.entries(f.sameRoute)) {
    const kept: Record<string, string[]> = {};
    for (const [snap, ids] of Object.entries(bySnap)) kept[snap] = ids.filter((id) => isStateId(id));
    index[key] = kept;
  }
  return index;
}

/**
 * C11 sameRoute for crawl set `m` (its set.json, already read and checked) under `root`: for state
 * `stateId` of member `snapshotId`, one key per OTHER crawled member whose graph can be read, mapping
 * to that member's sorted state ids with the same same-route key (sameRouteKey), [] when it has none.
 * Pending members (no snapshot) and members whose graph cannot be read are not keys; the caller draws
 * them from the manifest.
 *
 * Source: scores-set.json's sameRoute when it is current (currentSetIndex), else buildSameRoute over
 * the member graphs, with the rules measureSet applies (a graph of another snapshot id or crawl set
 * is not this set's member). Both give the same index for the same graph.json bytes.
 *
 * Throws NotFoundError for a snapshot or state id that is malformed, a snapshot that is not a crawled
 * member of the set or whose graph cannot be read, and a state that is not in it. Every file is read
 * through the descriptor-checked reader under `root` (no symlink below it). @internal
 * src/read/index.ts only (takes a root).
 */
export function sameRouteIn(root: string, m: CrawlSetManifest, snapshotId: string, stateId: string): Record<string, string[]> {
  const notFound = (): NotFoundError => new NotFoundError(`No state ${shown(stateId)} of snapshot ${shown(snapshotId)} in crawl set ${shown(m.id)}`);
  if (!isSnapshotId(snapshotId) || !isStateId(stateId)) throw notFound();
  const ids = [...new Set(m.members.flatMap((x) => (x.snapshotId !== null && isSnapshotId(x.snapshotId) ? [x.snapshotId] : [])))];
  if (!ids.includes(snapshotId)) throw notFound();
  const read = ids.map((id) => readRouteMember(root, id)).filter((r): r is RouteMemberRead => r !== null);
  let index = currentSetIndex(root, m.id, read);
  let members = read.map((r) => r.snapshotId);
  if (index === null) {
    const built: SameRouteMember[] = [];
    for (const r of read) {
      let g: ReturnType<typeof parsedRouteGraph>;
      try {
        g = parsedRouteGraph(r);
      } catch {
        continue; // another schemaVersion or a corrupt file: not readable, so not a key
      }
      if (g.id !== r.snapshotId || (g.crawlSet != null && g.crawlSet !== m.id)) continue;
      built.push({ snapshotId: r.snapshotId, states: g.states });
    }
    index = buildSameRoute(built);
    members = built.map((b) => b.snapshotId);
  }
  if (!members.includes(snapshotId)) throw notFound();
  // Own properties only: a snapshot id such as 'constructor' must not reach Object.prototype.
  const idsOf = (bySnap: Record<string, string[]>, id: string): string[] => (Object.hasOwn(bySnap, id) ? bySnap[id] : []);
  const key = Object.keys(index).find((k) => idsOf(index[k], snapshotId).includes(stateId));
  if (key === undefined) throw notFound();
  const out: Record<string, string[]> = {};
  for (const id of members) if (id !== snapshotId) out[id] = [...idsOf(index[key], id)];
  return out;
}
