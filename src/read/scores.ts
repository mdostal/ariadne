// Reading a run directory's scores.json (C2), checking it against its snapshot (staleness), and
// scoring it at read time (C3 loadScores).
//
// Like everything under src/read, this has no path to node:sqlite: from src/measure it imports
// scores.ts (types, versions, staleness), leaves/registry.ts (registryVersion), curves.ts (types),
// curves-store.ts (the curves store) and tree.ts (the pure roll-up), never src/measure/index.ts,
// which writes scores.sqlite.
//
// The *AtPath functions take a run directory, not a snapshot id: their caller is the CLI, whose
// run-dir argument comes from the person running it. loadScoresIn and curvesReaderIn take a root
// too: src/read/index.ts calls them with the roots createReadApi() was given. None of them is
// re-exported from src/read/index.ts (the read library's front door takes ids only). Files are
// read through openIn(), so a symlinked scores.json, graph.json or curves file is refused
// (NotFoundError).
import { createHash } from 'node:crypto';
import { curvesStoreAt } from '../measure/curves-store.ts';
import type { CurvesFile, CurvesSelection } from '../measure/curves.ts';
import { graphHash, MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, staleness } from '../measure/scores.ts';
import type { LeafId, LeafScope, ScoresFile, StaleReason } from '../measure/scores.ts';
import { REGISTRY } from '../measure/leaves/registry.ts';
import { scoreSnapshot, type ScoredSnapshot } from '../measure/tree.ts';
import { PathEscapeError } from '../paths.ts';
import { isCurvesName, isFileIn, isSnapshotId, NoScoresError, NotFoundError, readBytesIn, readTextIn, resolveIn } from './validate.ts';

/** scores.json has a scoresVersion this code does not read: a re-measure rewrites it. */
export class UnsupportedScoresError extends Error {}

function inRunDir<T>(runDir: string, file: string, read: (dir: string, f: string) => T): T {
  try {
    return read(runDir, file);
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No ${file} in ${runDir}`);
    throw e;
  }
}

/**
 * The scores.json of `runDir`, or null when there is none. Throws UnsupportedScoresError for another
 * scoresVersion, NotFoundError when scores.json is a symlink, and the parser's error for a corrupt file.
 */
export function readScoresFileAtPath(runDir: string): ScoresFile | null {
  const text = inRunDir(runDir, 'scores.json', readTextIn);
  return text === null ? null : parseScores(text);
}

/** Parses scores.json text; throws UnsupportedScoresError for another scoresVersion and the parser's error for a corrupt file. */
function parseScores(text: string): ScoresFile {
  const scores = JSON.parse(text) as ScoresFile | null;
  if (scores?.scoresVersion !== SCORES_VERSION) {
    throw new UnsupportedScoresError(`Unsupported scoresVersion ${scores?.scoresVersion} (expected ${SCORES_VERSION}); re-measure needed`);
  }
  return scores;
}

/**
 * Why `scores` no longer matches the graph whose bytes are `graphBytes` (null: there is no
 * graph.json, which reads as 'graph-changed'), or null when it does. The current measure config is
 * the one in force for the snapshot's target, read from graph.json: scores.json's own
 * measureConfig.target is the file's claim, not the snapshot's. A graph.json with no target reads
 * as 'graph-changed'.
 */
function stalenessOf(scores: ScoresFile, graphBytes: Uint8Array | null): StaleReason | null {
  if (graphBytes === null) return 'graph-changed';
  const hash = graphHash(graphBytes);
  if (hash !== scores.graphHash) return 'graph-changed';
  const target = graphTargetOf(hash, graphBytes);
  if (target === null) return 'graph-changed';
  const current = measureConfigHash(resolvedMeasureConfig(target));
  return staleness(scores, graphBytes, current, MEASURE_VERSION, REGISTRY.registryVersion);
}

/** snapshot.target of the graph.json whose bytes are `bytes` (sha256 `hash`), or null when it has none. Cached by hash: graph.json is parsed once per content. */
function graphTargetOf(hash: string, bytes: Uint8Array): string | null {
  const known = graphTargets.get(hash);
  if (known !== undefined) return known;
  let target: unknown;
  try {
    target = (JSON.parse(new TextDecoder().decode(bytes)) as { snapshot?: { target?: unknown } } | null)?.snapshot?.target;
  } catch {
    return null;
  }
  if (typeof target !== 'string') return null;
  graphTargets.set(hash, target);
  return target;
}

/**
 * SnapshotSummary.scores.stale (ui-crawl-sets-list): why the scores.json bytes `scoresBytes` no
 * longer match the graph.json bytes `graphBytes` (null: the snapshot has no graph.json yet, which
 * reads as 'graph-changed'), by the C2 rule stalenessOf applies (loadScores uses the same function, with
 * the target read from graph.json). Null when they match, and also when
 * the bytes are not a scores.json this code reads (corrupt, or another scoresVersion): nothing can be
 * said about such a file here, and loadScores reports it when the scores are opened.
 * @internal src/read/sets.ts only (takes bytes already read).
 */
export function scoresBytesStaleness(scoresBytes: Uint8Array, graphBytes: Uint8Array | null): StaleReason | null {
  let scores: ScoresFile;
  try {
    scores = parseScores(new TextDecoder().decode(scoresBytes));
  } catch {
    return null;
  }
  // The fields stalenessOf compares. The target comes from graph.json (graphTargetOf), never from
  // scores.measureConfig.target, so this list and loadScores agree.
  if (typeof scores.graphHash !== 'string' || typeof scores.measureConfigHash !== 'string' || typeof scores.measureVersion !== 'string'
    || typeof scores.registryVersion !== 'number') {
    return null;
  }
  return stalenessOf(scores, graphBytes);
}

/**
 * Why the scores.json of `runDir` no longer matches the snapshot, or null when it does (precedence:
 * graph-changed > measure-config-changed > measure-version-changed > leaves-added). The current
 * measure config is the one in force for the scores' target. Throws NotFoundError when the run
 * directory has no graph.json or no scores.json.
 */
export function scoresStalenessAtPath(runDir: string, scores: ScoresFile | null = readScoresFileAtPath(runDir)): StaleReason | null {
  if (scores === null) throw new NotFoundError(`No scores.json in ${runDir}`);
  const graphBytes = inRunDir(runDir, 'graph.json', readBytesIn);
  if (graphBytes === null) throw new NotFoundError(`No graph.json in ${runDir}`);
  return stalenessOf(scores, graphBytes);
}

export interface RankedState {
  stateId: string;
  route: string;
  title: string;
  /** The leaf's raw value at each scope; null when the leaf was not measured, not applicable or failed. */
  page: number | null;
  fold: number | null;
}

/**
 * Every state of `scores`, ranked by `leaf` at `scope` descending (states with no value last), then
 * route ascending, then state id ascending. Strings compare by code unit, so the order is the same
 * on every machine.
 */
export function rankStates(scores: ScoresFile, leaf: LeafId = 'items.controls', scope: LeafScope = 'page'): RankedState[] {
  const valueOf = (v: { value: number | null; status: string } | undefined): number | null =>
    v?.status === 'ok' ? v.value : null;
  const rows = Object.entries(scores.states).map(([stateId, s]) => ({
    row: {
      stateId,
      route: s.route,
      title: s.title,
      page: valueOf(s.leaves[leaf]?.page),
      fold: valueOf(s.leaves[leaf]?.fold),
    },
    key: valueOf(s.leaves[leaf]?.[scope]),
  }));
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const byValue = (a: number | null, b: number | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : b - a;
  rows.sort((a, b) => byValue(a.key, b.key) || cmp(a.row.route, b.row.route) || cmp(a.row.stateId, b.row.stateId));
  return rows.map((r) => r.row);
}

// ---------- C3 / C11: read-time scoring ----------

/** What loadScores returns: the scored snapshot under the selected curves, and whether scores.json is stale. */
export type LoadedScores = ScoredSnapshot & { stale: StaleReason | null };

/** A short form of a caller's value for an error message. The value can be anything, so it is never converted. */
function shown(v: unknown): string {
  return typeof v === 'string' ? JSON.stringify(v.slice(0, 80)) : `(a ${v === null ? 'null' : typeof v})`;
}

/** Runs `fn`, turning a path that resolves outside its root (or through a symlink) into NotFoundError(`message`). */
function confined<T>(message: string, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(message);
    throw e;
  }
}

/** A small least-recently-used map: get() refreshes an entry, set() evicts the oldest past `max`. */
export class LruCache<K, V> {
  readonly #map = new Map<K, V>();
  constructor(readonly max: number) {}
  get(key: K): V | undefined {
    if (!this.#map.has(key)) return undefined;
    const v = this.#map.get(key) as V;
    this.#map.delete(key);
    this.#map.set(key, v);
    return v;
  }
  set(key: K, value: V): void {
    this.#map.delete(key);
    this.#map.set(key, value);
    while (this.#map.size > this.max) this.#map.delete(this.#map.keys().next().value as K);
  }
  /** Keys, least recently used first. */
  keys(): K[] {
    return [...this.#map.keys()];
  }
  get size(): number {
    return this.#map.size;
  }
  clear(): void {
    this.#map.clear();
  }
}

/** snapshot.target by graph.json sha256, for staleness (graphTargetOf). */
const graphTargets = new LruCache<string, string>(64);

/** How many scored snapshots loadScores keeps (outline Part 3b: a flayr-sized table re-reads the same members). */
export const SCORED_CACHE_MAX = 32;

/**
 * Scored snapshots by `${sha256(scores.json bytes)}|${curves name}|${curves contentHash}` ('none' for
 * no curves). The key is the content, so it needs no invalidation: a re-measure changes the bytes, a
 * curves switch changes the name. Entries are deep-frozen because callers share them. Staleness is
 * not cached. @internal Exported for tests.
 */
export const scoredCache = new LruCache<string, ScoredSnapshot>(SCORED_CACHE_MAX);

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v)) deepFreeze(x);
  }
  return v;
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** The curves store as the read library sees it: names validated, and every refusal a NotFoundError. */
export interface CurvesReader {
  listCurves(): { name: string; current: boolean }[];
  loadCurves(name: string): CurvesFile;
  /** 'none' -> null; 'current' -> the pointed-to file, or null while the pointer is null; a name -> that file. */
  resolve(sel: CurvesSelection): CurvesFile | null;
}

/**
 * The curves store over `home`/curves and the repo's curves/ (`repo`; undefined or null: no repo
 * source; the caller supplies it, it is never derived from this code's location). Throws NotFoundError when `home`/curves resolves outside `home` (a symlinked
 * directory), and turns a curves file reached through a symlink into NotFoundError. A malformed
 * name is NotFoundError before any path is built (isCurvesName). @internal src/read/index.ts only.
 */
export function curvesReaderIn(home: string, repo?: string | null): CurvesReader {
  const store = (): ReturnType<typeof curvesStoreAt> => {
    const dir = confined('No curves directory under ARIADNE_HOME', () => resolveIn(home, 'curves'));
    return curvesStoreAt({ home: dir, repo: repo ?? null });
  };
  const loadCurves = (name: string): CurvesFile => {
    if (!isCurvesName(name)) throw new NotFoundError(`No curves named ${shown(name)}`);
    return confined(`No curves named ${shown(name)}`, () => store().loadCurves(name));
  };
  const listCurves = (): { name: string; current: boolean }[] =>
    confined('A curves file or directory resolves outside its root', () => store().listCurves());
  const resolveSelection = (sel: CurvesSelection): CurvesFile | null => {
    if (sel === 'none') return null;
    if (sel !== 'current') return loadCurves(sel);
    const { current } = confined('No curves pointer under ARIADNE_HOME', () => store().readCurrent());
    return current === null ? null : loadCurves(current);
  };
  return { listCurves, loadCurves, resolve: resolveSelection };
}

/**
 * C11 loadScores for snapshot `id` under `runsRoot`: scores.json scored at read time with the curves
 * `o.curves` selects ('current' by default, which is no curves while the pointer is null), plus
 * the staleness of scores.json against graph.json, recomputed on every call. Throws NotFoundError for
 * a malformed or unknown id or curves name, a snapshot with no scores.json (NoScoresError, a
 * NotFoundError thrown for that case only), or a file or directory
 * that resolves outside its root; UnsupportedScoresError for another scoresVersion. Writes nothing.
 * @internal src/read/index.ts only (takes a root).
 */
export function loadScoresIn(runsRoot: string, curves: CurvesReader, id: string, o?: { curves?: CurvesSelection }): LoadedScores {
  const notFound = `No scores for snapshot ${shown(id)}`;
  if (!isSnapshotId(id)) throw new NotFoundError(notFound);
  const sel: unknown = o?.curves ?? 'current';
  if (typeof sel !== 'string' || !(sel === 'current' || sel === 'none' || isCurvesName(sel))) {
    throw new NotFoundError(`No curves named ${shown(sel)}`);
  }
  const bytes = confined(notFound, () => readBytesIn(runsRoot, id, 'scores.json'));
  if (bytes === null) {
    // "Not measured" only for a snapshot that exists (a graph.json or checkpoint.json of its own) and
    // has no scores.json file. An unknown id or any refused path stays a plain NotFoundError.
    const exists = confined(notFound, () => isFileIn(runsRoot, id, 'graph.json') || isFileIn(runsRoot, id, 'checkpoint.json'));
    throw exists ? new NoScoresError(notFound) : new NotFoundError(notFound);
  }
  const file = curves.resolve(sel);
  const key = `${sha256(bytes)}|${file ? `${file.name}|${file.contentHash}` : 'none'}`;
  let scored = scoredCache.get(key);
  if (scored === undefined) {
    scored = deepFreeze(scoreSnapshot(parseScores(bytes.toString('utf8')), file, sel));
    scoredCache.set(key, scored);
  }
  const graphBytes = confined(notFound, () => readBytesIn(runsRoot, id, 'graph.json'));
  return { ...scored, selection: sel, stale: stalenessOf(scored.raw, graphBytes) };
}
