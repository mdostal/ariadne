// Reading a run directory's scores.json (C2), checking it against its snapshot (staleness), and
// scoring it at read time (C3 loadScores).
//
// Like everything under src/read, this has no path to node:sqlite: from src/measure it imports
// scores.ts (types, versions, staleness), leaves/registry.ts (registryVersion), curves.ts (types),
// curves-store.ts (the curves store) and tree.ts (the pure roll-up), never src/measure/index.ts,
// which writes scores.sqlite.
//
// From src/measure/engines it imports in-force.ts and klm.ts (pure: the preset rule and the seconds
// label, ui-flows) and types.ts (types), never an engine that runs a browser, and never engine B's
// cogulator.ts or its operator table (ui-engine-ab: engine B's label is read off the stored timing).
//
// The *AtPath functions take a run directory, not a snapshot id: their caller is the CLI, whose
// run-dir argument comes from the person running it. loadScoresIn and curvesReaderIn take a root
// too: src/read/index.ts calls them with the roots createReadApi() was given. None of them is
// re-exported from src/read/index.ts (the read library's front door takes ids only). Files are
// read through openIn(), so a symlinked scores.json, graph.json or curves file is refused
// (NotFoundError).
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, readFileSync, readSync } from 'node:fs';
import { curvesStoreAt } from '../measure/curves-store.ts';
import type { CurvesFile, CurvesSelection } from '../measure/curves.ts';
import { graphHash, MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, staleness } from '../measure/scores.ts';
import type { LeafId, LeafScope, QualifiedLeafId, ResolvedMeasureConfig, ScoresFile, StaleReason } from '../measure/scores.ts';
import { presetInForce } from '../measure/engines/in-force.ts';
import { timingLabel } from '../measure/engines/klm.ts';
import type { PathTiming } from '../measure/engines/types.ts';
import type { ViewportClass } from '../model.ts';
import { REGISTRY } from '../measure/leaves/registry.ts';
import { scoreSnapshot, type ScoredSnapshot } from '../measure/tree.ts';
import { overlayFlows, readOverlayIn } from '../crawl/overlay-format.ts';
import { withAcceptedFlows, type FlowDecl } from '../measure/config.ts';
import { PathEscapeError } from '../paths.ts';
import { isCurvesName, isFileIn, isSnapshotId, NoScoresError, NotFoundError, openIn, readBytesIn, readTextIn, resolveIn } from './validate.ts';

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
 * The accepted flows of a target's overlay as measure merges them (overlayFlows: FlowDecl fields only,
 * overlay order), or null when the overlay cannot be read or fails validation (then nothing can be
 * said about it, and the embedded flows stand). [] for a target with no overlay.
 */
export type OverlayFlowsOf = (target: string) => readonly FlowDecl[] | null;

/**
 * An OverlayFlowsOf reading ARIADNE_HOME `home` through readOverlayIn (src/crawl/overlay-format.ts:
 * confined, no symlink, validated), each target at most once per reader. Create one per call, so a
 * CLI write is seen by the next read. @internal src/read only (takes a root).
 */
export function overlayFlowsIn(home: string): OverlayFlowsOf {
  const seen = new Map<string, readonly FlowDecl[] | null>();
  return (target) => {
    if (!seen.has(target)) {
      let flows: readonly FlowDecl[] | null;
      try {
        flows = overlayFlows(readOverlayIn(home, target));
      } catch {
        flows = null;
      }
      seen.set(target, flows);
    }
    return seen.get(target) ?? null;
  };
}

/** The fields of a scores.json the C2 staleness rule reads (stalenessOf, currentConfigHash). */
export type StalenessFields = Pick<ScoresFile, 'graphHash' | 'measureConfigHash' | 'measureVersion' | 'registryVersion' | 'measureConfig'>;

/**
 * A graph.json as the staleness rule sees it: the sha256 of its bytes, and its snapshot.target (null
 * when it has none), asked for only when the hashes match.
 */
export interface GraphFacts {
  hash: string;
  target(): string | null;
}

/** staleness() hashes the graph bytes it is given; stalenessOf has compared the hashes already, so it hands over these. */
const NO_BYTES = new Uint8Array(0);
const NO_BYTES_HASH = graphHash(NO_BYTES);

/**
 * Why `scores` no longer matches the graph `graph` (null: there is no graph.json, which reads as
 * 'graph-changed'), or null when it does. The current measure config is the one in force for the
 * snapshot's target, read from graph.json: scores.json's own measureConfig.target is the file's claim,
 * not the snapshot's. A graph.json with no target reads as 'graph-changed'. `overlayOf` gives the
 * target overlay's accepted flows (currentConfigHash); without it the overlay is not consulted.
 * The graph's hash is compared here, so no graph byte is hashed again (t-048); staleness() still
 * applies the other rules in their order.
 */
function stalenessOf(scores: StalenessFields, graph: GraphFacts | null, overlayOf?: OverlayFlowsOf): StaleReason | null {
  if (graph === null || graph.hash !== scores.graphHash) return 'graph-changed';
  const target = graph.target();
  if (target === null) return 'graph-changed';
  const rest = { graphHash: NO_BYTES_HASH, measureConfigHash: scores.measureConfigHash, measureVersion: scores.measureVersion, registryVersion: scores.registryVersion };
  return staleness(rest, NO_BYTES, currentConfigHash(scores, target, overlayOf), MEASURE_VERSION, REGISTRY.registryVersion);
}

/** GraphFacts of graph.json bytes already read (sha256 `hash`). */
function graphFactsOfBytes(bytes: Uint8Array, hash: string = sha256(bytes)): GraphFacts {
  return { hash, target: () => graphTargetOf(hash, () => ({ bytes, hash })) };
}

/**
 * The hash scores.measureConfigHash is compared with: the measure config as measure would resolve it
 * now, as far as the read library can see it. Measure appends the target overlay's accepted flows to
 * the config's flows, a config flow winning on an equal id (withAcceptedFlows, flows-accept-cli).
 * - No measure config file (measureConfig.sourcePath null): the built-in config of `target` with the
 *   overlay's accepted flows (`overlayOf`), so an accept, a reject, a rename or a changed accepted
 *   flow reads as 'measure-config-changed', and so does a change to that default. Priorities are not
 *   part of it, so they never make scores stale. With no `overlayOf`, or an overlay that cannot be
 *   read, the flows the scores embed stand in for it.
 * - A file: the embedded config, re-hashed (it must still name `target` and match its own recorded
 *   hash), with the overlay's accepted flows merged in again. The file is not re-read here (the read
 *   library opens nothing outside its roots), so the file's own flows cannot be told from accepted
 *   ones: an accept or rename since the measure shows, a reject or a changed accepted flow does not
 *   (`measure --show` re-resolves the whole config and reports those).
 */
function currentConfigHash(scores: Pick<ScoresFile, 'measureConfig'>, target: string, overlayOf?: OverlayFlowsOf): string {
  const mc: Partial<ScoresFile['measureConfig']> | null | undefined = scores.measureConfig;
  const accepted = overlayOf?.(target) ?? null;
  if (typeof mc === 'object' && mc !== null && typeof mc.sourcePath === 'string' && mc.target === target) {
    const used = mc as ScoresFile['measureConfig'];
    return measureConfigHash(accepted === null || !Array.isArray(used.flows) ? used : { ...used, flows: withAcceptedFlows(used.flows, accepted) });
  }
  const embedded = typeof mc === 'object' && mc !== null && mc.target === target && Array.isArray(mc.flows) ? mc.flows : [];
  return measureConfigHash({ ...resolvedMeasureConfig(target), flows: accepted === null ? embedded : withAcceptedFlows([], accepted) });
}

/**
 * snapshot.target of the graph.json whose sha256 is `hash`, or null when it has none. Cached by hash:
 * graph.json is parsed once per content. `read` gives the bytes and their hash; when they no longer
 * hash to `hash` (the file changed during the call) the answer is null, which reads as 'graph-changed'.
 */
function graphTargetOf(hash: string, read: () => { bytes: Uint8Array; hash: string }): string | null {
  const known = graphTargets.get(hash);
  if (known !== undefined) return known;
  const now = read();
  if (now.hash !== hash) return null;
  let target: unknown;
  try {
    target = (JSON.parse(new TextDecoder().decode(now.bytes)) as { snapshot?: { target?: unknown } } | null)?.snapshot?.target;
  } catch {
    return null;
  }
  const found = typeof target === 'string' ? target : null;
  graphTargets.set(hash, found);
  return found;
}

/**
 * The fields of the scores.json bytes `scoresBytes` that staleness reads, or null when the bytes are
 * not a scores.json this code reads (corrupt, or another scoresVersion) or lack one of those fields:
 * nothing can be said about such a file here, and loadScores reports it when the scores are opened.
 */
function stalenessFieldsOfBytes(scoresBytes: Uint8Array): StalenessFields | null {
  let scores: ScoresFile;
  try {
    scores = parseScores(new TextDecoder().decode(scoresBytes));
  } catch {
    return null;
  }
  // The fields stalenessOf compares. The target comes from graph.json (graphTargetOf), never from
  // scores.measureConfig.target, so the list and loadScores agree.
  if (typeof scores.graphHash !== 'string' || typeof scores.measureConfigHash !== 'string' || typeof scores.measureVersion !== 'string'
    || typeof scores.registryVersion !== 'number') {
    return null;
  }
  const { graphHash: g, measureConfigHash, measureVersion, registryVersion, measureConfig } = scores;
  return { graphHash: g, measureConfigHash, measureVersion, registryVersion, measureConfig };
}

/**
 * SnapshotSummary.scores.stale (ui-crawl-sets-list): why the scores.json bytes `scoresBytes` no
 * longer match the graph.json bytes `graphBytes` (null: the snapshot has no graph.json yet, which
 * reads as 'graph-changed'), by the C2 rule stalenessOf applies (loadScores uses the same function, with
 * the target read from graph.json). Null when they match, and also when the bytes are not a
 * scores.json this code reads (corrupt, or another scoresVersion). @internal src/read only (takes bytes already read).
 */
export function scoresBytesStaleness(scoresBytes: Uint8Array, graphBytes: Uint8Array | null, overlayOf?: OverlayFlowsOf): StaleReason | null {
  const fields = stalenessFieldsOfBytes(scoresBytes);
  return fields === null ? null : stalenessOf(fields, graphBytes === null ? null : graphFactsOfBytes(graphBytes), overlayOf);
}

/**
 * The listing's form of scoresBytesStaleness (t-048): the staleness fields of the scores.json in
 * `scores` (its own and the graph's are read only when the fields of that content are not cached),
 * so a listing can keep them per run and judge staleness again on every call, overlay included,
 * without reading a file. null: not a scores.json this code reads. @internal src/read/sets.ts only.
 */
export function stalenessFieldsOf(scores: OpenedFile): StalenessFields | null {
  const hash = scores.hash();
  const known = stalenessFieldsCache.get(hash);
  if (known !== undefined) return known;
  const now = scores.read();
  const fields = stalenessFieldsOfBytes(now.bytes);
  stalenessFieldsCache.set(now.hash, fields);
  return fields;
}

/** stalenessOf for the fields stalenessFieldsOf kept (C2: the one rule). @internal src/read/sets.ts only. */
export function fieldsStaleness(fields: StalenessFields, graph: GraphFacts | null, overlayOf?: OverlayFlowsOf): StaleReason | null {
  return stalenessOf(fields, graph, overlayOf);
}

/**
 * Why the scores.json of `runDir` no longer matches the snapshot, or null when it does (precedence:
 * graph-changed > measure-config-changed > measure-version-changed > leaves-added). The current
 * measure config is the one in force for the scores' target; `overlayOf` (the CLI passes
 * overlayFlowsIn(ARIADNE_HOME)) adds the target overlay's accepted flows. Throws NotFoundError when
 * the run directory has no graph.json or no scores.json.
 */
export function scoresStalenessAtPath(runDir: string, scores: ScoresFile | null = readScoresFileAtPath(runDir), overlayOf?: OverlayFlowsOf): StaleReason | null {
  if (scores === null) throw new NotFoundError(`No scores.json in ${runDir}`);
  const graphBytes = inRunDir(runDir, 'graph.json', readBytesIn);
  if (graphBytes === null) throw new NotFoundError(`No graph.json in ${runDir}`);
  return stalenessOf(scores, graphFactsOfBytes(graphBytes), overlayOf);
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

/** snapshot.target by graph.json sha256, for staleness (graphTargetOf); null for a graph with none. */
const graphTargets = new LruCache<string, string | null>(64);

/** The staleness fields of a scores.json by the sha256 of its bytes (stalenessFieldsOf); null for one this code cannot read. */
const stalenessFieldsCache = new LruCache<string, StalenessFields | null>(256);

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

// ---------- t-048: a file's stamp before its hash ----------
//
// The caches above and below are keyed by the sha256 of a file's bytes. Finding that key used to read
// and hash the whole file on every request. Now each file is opened through openIn() as before, its
// stamp (device, inode, size, modification and change time in ns) is read with fstat on that
// descriptor, and when the stamp is the one recorded for that path the recorded sha256 is used: no
// byte is read or hashed. The sha256 stays every cache's key; the stamp only says whether the hash
// recorded for a path still holds.
//
// A rewrite in the same clock tick as the last change can keep the size and both times. Any later
// rewrite sets both times to its own tick, so a stamp whose modification or change time is older than
// the read by more than a tick always changes. A stamp is therefore trusted only when the older of
// the two times is at least SETTLED_NS before the read began (the racy-git rule): a file changed less
// than a second before it was read is hashed again on its next read, and from then on its stamp stands.

/**
 * Bytes and files hashed by the read library's cache keys (scores.ts, sets.ts) since the process
 * started. A warm request with unchanged files adds 0 to both. @internal Exported for tests and the
 * perf budget spec (ui/e2e/perf/read-cache-budget.spec.ts); never re-exported from src/read/index.ts.
 */
export const hashCounter = { bytes: 0, files: 0 };

/** sha256 of `data`, counted in hashCounter. */
export function sha256(data: Uint8Array): string {
  hashCounter.bytes += data.byteLength;
  hashCounter.files += 1;
  return createHash('sha256').update(data).digest('hex');
}

/** How long after its last change a file must have been read for its stamp to be trusted: 1 s, well above the timestamp granularity of any Linux file system. */
export const SETTLED_NS = 1_000_000_000n;

/** A file's stamp, from fstat on its open descriptor, and the older of its modification and change times. */
export interface FileStamp {
  key: string;
  oldestNs: bigint;
}

/** The stamp of the open descriptor `fd` (never of a path: the file stamped is the file read). */
export function stampOf(fd: number): FileStamp {
  const st = fstatSync(fd, { bigint: true });
  return { key: `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`, oldestNs: st.mtimeNs < st.ctimeNs ? st.mtimeNs : st.ctimeNs };
}

/** The wall clock in ns, on the same clock as file times. */
export const nowNs = (): bigint => BigInt(Date.now()) * 1_000_000n;

/** Whether a reading begun at `readAtNs` of a file stamped `s` may stand for that file while its stamp is unchanged. */
export function settled(s: FileStamp, readAtNs: bigint): boolean {
  return readAtNs - s.oldestNs >= SETTLED_NS;
}

/** The sha256 last recorded for a path, with the stamp it was recorded under and whether that stamp may be trusted. */
interface RecordedHash {
  stamp: string;
  hash: string;
  trusted: boolean;
}

/** How many paths' hashes are recorded (a flayr-sized home view lists a few hundred files). */
export const RECORDED_HASHES_MAX = 1024;

/** Recorded sha256 by path (`root` and parts). Bounded; an entry is used only while its stamp holds. @internal Exported for tests. */
export const recordedHashes = new LruCache<string, RecordedHash>(RECORDED_HASHES_MAX);

/**
 * A regular file opened through openIn(), stamped on its descriptor. The caller closes it.
 * @internal src/read only.
 */
export interface OpenedFile {
  readonly stamp: FileStamp;
  /** When the open began, on the clock of nowNs (for settled()). */
  readonly openedAtNs: bigint;
  /**
   * The sha256 of the file: the one recorded for this path when the stamp is unchanged and trusted,
   * so nothing is read; else read()'s hash.
   */
  hash(): string;
  /** The whole file, read once from the descriptor, and its sha256 (hashed once, then recorded for the path). */
  read(): { bytes: Buffer; hash: string };
  /** The whole file, read once from the descriptor, without hashing it. */
  bytes(): Buffer;
  /** At most the first `max` bytes, read at offset 0 (for a look at a large file's leading key). */
  prefix(max: number): Buffer;
  close(): void;
}

/**
 * Opens the regular file at `parts` under `root` through openIn() (confined, no symlink, the
 * descriptor checked) and stamps it; null when there is no such file. Throws as openIn does
 * (PathEscapeError for a path outside `root` or through a symlink). @internal src/read only.
 */
export function openFileIn(root: string, ...parts: string[]): OpenedFile | null {
  const openedAtNs = nowNs();
  const fd = openIn(root, ...parts);
  if (fd === null) return null;
  let stamp: FileStamp;
  try {
    stamp = stampOf(fd);
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  const where = JSON.stringify([root, ...parts]);
  let bytes: Buffer | undefined;
  let hashed: string | undefined;
  let open = true;
  const readBytes = (): Buffer => (bytes ??= readFileSync(fd));
  const read = (): { bytes: Buffer; hash: string } => {
    const b = readBytes();
    if (hashed === undefined) {
      hashed = sha256(b);
      recordedHashes.set(where, { stamp: stamp.key, hash: hashed, trusted: settled(stamp, openedAtNs) });
    }
    return { bytes: b, hash: hashed };
  };
  return {
    stamp,
    openedAtNs,
    hash: () => {
      if (hashed !== undefined) return hashed;
      const r = recordedHashes.get(where);
      return r !== undefined && r.trusted && r.stamp === stamp.key ? r.hash : read().hash;
    },
    read,
    bytes: readBytes,
    prefix: (max) => {
      if (bytes !== undefined) return bytes.subarray(0, max);
      const buf = Buffer.alloc(max);
      let n = 0;
      while (n < max) {
        const got = readSync(fd, buf, n, max - n, n);
        if (got === 0) break;
        n += got;
      }
      return buf.subarray(0, n);
    },
    close: () => {
      if (open) closeSync(fd);
      open = false;
    },
  };
}

/**
 * Parsed scores.json files by sha256 of their bytes, deep-frozen. loadScores (under each curves
 * version) and leafQuantiles (for every member of a viewport class) share them, so a flayr-sized
 * scores.json is parsed once per content, not once per call or per curves switch (ui-states-table).
 * Keyed by content, so it needs no invalidation. @internal Exported for tests.
 */
export const parsedCache = new LruCache<string, ScoresFile>(SCORED_CACHE_MAX);

/**
 * The ScoresFile in the opened scores.json `f`, parsed once per content, and the sha256 it is cached
 * under; throws as parseScores does. Its bytes are read only when that content is not parsed yet.
 */
function parsedScores(f: OpenedFile): { scores: ScoresFile; hash: string } {
  const known = parsedCache.get(f.hash());
  if (known !== undefined) return { scores: known, hash: f.hash() };
  const { bytes, hash } = f.read();
  let scores = parsedCache.get(hash);
  if (scores === undefined) {
    scores = deepFreeze(parseScores(new TextDecoder().decode(bytes)));
    parsedCache.set(hash, scores);
  }
  return { scores, hash };
}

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
export function loadScoresIn(runsRoot: string, curves: CurvesReader, id: string, o?: { curves?: CurvesSelection }, overlayOf?: OverlayFlowsOf): LoadedScores {
  const notFound = `No scores for snapshot ${shown(id)}`;
  if (!isSnapshotId(id)) throw new NotFoundError(notFound);
  const sel: unknown = o?.curves ?? 'current';
  if (typeof sel !== 'string' || !(sel === 'current' || sel === 'none' || isCurvesName(sel))) {
    throw new NotFoundError(`No curves named ${shown(sel)}`);
  }
  const f = confined(notFound, () => openFileIn(runsRoot, id, 'scores.json'));
  if (f === null) {
    // "Not measured" only for a snapshot that exists (a graph.json or checkpoint.json of its own) and
    // has no scores.json file. An unknown id or any refused path stays a plain NotFoundError.
    const exists = confined(notFound, () => isFileIn(runsRoot, id, 'graph.json') || isFileIn(runsRoot, id, 'checkpoint.json'));
    throw exists ? new NoScoresError(notFound) : new NotFoundError(notFound);
  }
  let scored: ScoredSnapshot;
  try {
    const file = curves.resolve(sel);
    const keyOf = (hash: string): string => `${hash}|${file ? `${file.name}|${file.contentHash}` : 'none'}`;
    const hit = scoredCache.get(keyOf(f.hash()));
    if (hit !== undefined) {
      scored = hit;
    } else {
      const { scores, hash } = parsedScores(f);
      scored = scoredCache.get(keyOf(hash)) ?? deepFreeze(scoreSnapshot(scores, file, sel));
      scoredCache.set(keyOf(hash), scored);
    }
  } finally {
    f.close();
  }
  const graph = confined(notFound, () => openFileIn(runsRoot, id, 'graph.json'));
  try {
    return { ...scored, selection: sel, stale: stalenessOf(scored.raw, graph === null ? null : graphFactsOf(graph), overlayOf) };
  } finally {
    graph?.close();
  }
}

/** GraphFacts of an opened graph.json: its hash by stamp, its bytes read only when its target is not known for that hash. */
function graphFactsOf(f: OpenedFile): GraphFacts {
  const hash = f.hash();
  return { hash, target: () => graphTargetOf(hash, f.read) };
}

// ---------- ui-states-table: within-set quantiles ("relative" colour) ----------

/**
 * leafQuantiles' result: per state-level leaf (`${leafId}@state`), the mid-rank quantile in [0, 1) of
 * each state, keyed `${snapshotId}:${stateId}`. Deep-frozen and shared between callers.
 */
export type LeafQuantiles = Record<QualifiedLeafId, Record<string, number>>;

/**
 * The within-set quantile of every ok raw value, per state-level leaf, over `members` (the scores
 * files of one viewport class), at `scope`. A leaf with no `scope` value but a 'whole' one uses the
 * whole value under both scopes. Mid-rank: q = (count below + 0.5 * count equal) / n, where n counts
 * the ok, finite values of that leaf only (n/a, failed and absent values get no quantile and are not
 * counted). Pure: reads nothing.
 */
export function quantilesOf(members: { snapshotId: string; scores: ScoresFile }[], scope: 'fold' | 'page'): LeafQuantiles {
  const byLeaf = new Map<QualifiedLeafId, { key: string; v: number }[]>();
  for (const m of members) {
    const states = m.scores.states;
    if (typeof states !== 'object' || states === null) continue;
    for (const [stateId, s] of Object.entries(states)) {
      const leaves = (s as { leaves?: unknown } | null)?.leaves;
      if (typeof leaves !== 'object' || leaves === null) continue;
      for (const [leafId, byScope] of Object.entries(leaves as Record<string, Partial<Record<LeafScope, { value: unknown; status: unknown }>> | null>)) {
        const lv = byScope?.[scope] ?? byScope?.whole;
        if (!lv || lv.status !== 'ok' || typeof lv.value !== 'number' || !Number.isFinite(lv.value)) continue;
        const id = `${leafId}@state` as QualifiedLeafId;
        let list = byLeaf.get(id);
        if (!list) byLeaf.set(id, (list = []));
        list.push({ key: `${m.snapshotId}:${stateId}`, v: lv.value });
      }
    }
  }
  return midRanks(byLeaf);
}

/** Mid-rank quantiles per leaf: q = (count below + 0.5 * count equal) / n over that leaf's values. */
function midRanks(byLeaf: Map<string, { key: string; v: number }[]>): LeafQuantiles {
  const out = {} as Record<string, Record<string, number>>;
  for (const [id, list] of byLeaf) {
    list.sort((a, b) => a.v - b.v);
    const n = list.length;
    const q: Record<string, number> = {};
    for (let i = 0; i < n;) {
      let j = i;
      while (j < n && list[j].v === list[i].v) j++;
      const value = (i + 0.5 * (j - i)) / n;
      for (let k = i; k < j; k++) q[list[k].key] = value;
      i = j;
    }
    out[id] = q;
  }
  return out as LeafQuantiles;
}

/**
 * ui-engine-ab: the key flowQuantiles ranks engine B's stored seconds under (FlowRecord.timings.B.seconds).
 * It is not a leaf: engine B's seconds have no curve and no score, only this within-set rank, so the
 * Flows table can colour its optional "B seconds" column "relative" like the raw path.* cells.
 */
export const ENGINE_B_SECONDS_KEY = 'timings.B@flow';

/** flowQuantiles' result: the path.* leaves' quantiles, plus engine B's seconds when any flow has them. */
export type FlowQuantiles = LeafQuantiles & { readonly [ENGINE_B_SECONDS_KEY]?: Record<string, number> };

/**
 * ui-flows: the within-set quantile of every ok raw flow-leaf value (the path.* leaves, scope 'whole'),
 * per leaf, over every flow of `members` (the scores files of one viewport class; auto flows included).
 * Keys: `${leafId}@flow`, then `${snapshotId}:${flowId}`. Same mid-rank rule as quantilesOf: n counts
 * the ok, finite values of that leaf only, so not-found (n/a) and failed values get no quantile.
 * ui-engine-ab: also engine B's seconds (timings.B.seconds) of every resolved flow that has them, under
 * ENGINE_B_SECONDS_KEY; a flow without timings.B (an older measure, or engine B failed) gets no quantile.
 * Pure: reads nothing.
 */
export function flowQuantilesOf(members: { snapshotId: string; scores: ScoresFile }[]): FlowQuantiles {
  const byLeaf = new Map<string, { key: string; v: number }[]>();
  const add = (id: string, key: string, v: number): void => {
    let list = byLeaf.get(id);
    if (!list) byLeaf.set(id, (list = []));
    list.push({ key, v });
  };
  for (const m of members) {
    const flows = m.scores.flows;
    if (typeof flows !== 'object' || flows === null) continue;
    for (const [flowId, f] of Object.entries(flows)) {
      const rec = f as { status?: unknown; timings?: { B?: { seconds?: unknown } | null } | null } | null;
      const bSeconds = rec?.status === 'resolved' ? rec.timings?.B?.seconds : undefined;
      if (typeof bSeconds === 'number' && Number.isFinite(bSeconds)) add(ENGINE_B_SECONDS_KEY, `${m.snapshotId}:${flowId}`, bSeconds);
      const leaves = (f as { leaves?: unknown } | null)?.leaves;
      if (typeof leaves !== 'object' || leaves === null) continue;
      for (const [leafId, lv] of Object.entries(leaves as Record<string, { value: unknown; status: unknown } | null>)) {
        if (!lv || lv.status !== 'ok' || typeof lv.value !== 'number' || !Number.isFinite(lv.value)) continue;
        add(`${leafId}@flow`, `${m.snapshotId}:${flowId}`, lv.value);
      }
    }
  }
  return midRanks(byLeaf) as FlowQuantiles;
}

/** How many leafQuantiles results are kept (a set has a few classes x two scopes). */
export const QUANTILES_CACHE_MAX = 32;

/**
 * leafQuantiles results by set, class, scope and the content hash of every member's scores.json.
 * Keyed by content, so a re-measure is never served stale. @internal Exported for tests.
 */
export const quantilesCache = new LruCache<string, LeafQuantiles>(QUANTILES_CACHE_MAX);

/**
 * C11 addition (ui-states-table): leafQuantiles for crawl set `setId` under `runsRoot`, over the
 * members `memberIds` (the set's snapshot ids of class `viewportClass`, from its set.json, which the
 * caller read and validated). Each member's scores.json is read through openIn() (confined to the
 * runs root, no symlink); a member with no scores.json, one reached through a symlink or outside the
 * root, one that cannot be parsed, or one that says it belongs to another set or class is left out.
 * Per call this reads each member's scores.json bytes once and hashes them; parsing and the quantiles
 * are cached by content. @internal src/read/index.ts only (takes a root).
 */
export function leafQuantilesIn(
  runsRoot: string, setId: string, memberIds: string[], o: { viewportClass: ViewportClass; scope: 'fold' | 'page' },
): LeafQuantiles {
  return memberQuantiles(runsRoot, setId, memberIds, o.viewportClass, o.scope, (files) => quantilesOf(files, o.scope));
}

/**
 * ui-flows: flowQuantilesOf for crawl set `setId` under `runsRoot`, over the members `memberIds` (the
 * set's snapshot ids of class `viewportClass`, from its set.json, which the caller read and validated).
 * Members are read, left out and cached exactly as leafQuantilesIn does (one read and hash per member
 * per call; parsing and the result cached by content, under a key of its own).
 * @internal src/read/index.ts only (takes a root).
 */
export function flowQuantilesIn(runsRoot: string, setId: string, memberIds: string[], o: { viewportClass: ViewportClass }): FlowQuantiles {
  return memberQuantiles(runsRoot, setId, memberIds, o.viewportClass, 'flow', flowQuantilesOf) as FlowQuantiles;
}

/** The shared reading and caching of leafQuantilesIn and flowQuantilesIn; `kind` keeps their cache keys apart. */
function memberQuantiles(
  runsRoot: string, setId: string, memberIds: string[], viewportClass: ViewportClass, kind: 'fold' | 'page' | 'flow',
  compute: (files: { snapshotId: string; scores: ScoresFile }[]) => LeafQuantiles,
): LeafQuantiles {
  const o = { viewportClass, scope: kind };
  const opened: { snapshotId: string; file: OpenedFile }[] = [];
  try {
    for (const id of memberIds) {
      if (!isSnapshotId(id)) continue;
      let file: OpenedFile | null;
      try {
        file = openFileIn(runsRoot, id, 'scores.json');
      } catch (e) {
        if (e instanceof PathEscapeError) continue;
        throw e;
      }
      if (file !== null) opened.push({ snapshotId: id, file });
    }
    const keyOf = (hashes: string[]): string => `${setId}|${o.viewportClass}|${o.scope}|${opened.map((m, i) => `${m.snapshotId}=${hashes[i]}`).join(',')}`;
    const cached = quantilesCache.get(keyOf(opened.map((m) => m.file.hash())));
    if (cached !== undefined) return cached;
    const files: { snapshotId: string; scores: ScoresFile }[] = [];
    const hashes: string[] = [];
    for (const m of opened) {
      // Read here, outside the try: a file-system error is thrown, not read as "no member".
      if (parsedCache.get(m.file.hash()) === undefined) m.file.read();
      let parsed: { scores: ScoresFile; hash: string };
      try {
        parsed = parsedScores(m.file);
      } catch {
        hashes.push(m.file.hash());
        continue; // corrupt, or another scoresVersion: loadScores reports it for that member
      }
      hashes.push(parsed.hash);
      const { scores } = parsed;
      if (scores.viewportClass !== o.viewportClass || (scores.crawlSet !== null && scores.crawlSet !== setId)) continue;
      files.push({ snapshotId: m.snapshotId, scores });
    }
    // Keyed by the hashes of the bytes actually parsed, so the entry matches its content.
    const result = deepFreeze(compute(files));
    quantilesCache.set(keyOf(hashes), result);
    return result;
  } finally {
    for (const m of opened) m.file.close();
  }
}

// ---------- ui-flows: the seconds label ----------

/**
 * The only label a stored flow timing is shown with (rule (c), docs/flows.md "Seconds are relative
 * predictions"): timingLabel() of engine A's module with the name of the preset in force for the
 * scores' viewport class under the measure config the scores were measured with (presetInForce).
 * A declared preset that fails validation (a damaged file) still names itself: its presetFor name.
 * Every engine's timing goes through it (ui-engine-ab): the engine id and version are the stored
 * timing's own ('B', 'cogulator@e1fd3ff'), never a constant, so engine B's module (cogulator.ts) is
 * never imported here and stays unreachable from src/read. Engine B gets the same preset as A.
 * Pure: takes values already read.
 */
export function flowTimingLabel(
  scores: Pick<ScoresFile, 'measureConfig' | 'viewportClass'>, timing: Pick<PathTiming, 'engine' | 'version'>,
): string {
  let name: string;
  try {
    name = presetInForce(scores.measureConfig ?? { presets: {}, presetFor: {} as ResolvedMeasureConfig['presetFor'] }, scores.viewportClass).name;
  } catch {
    const declared: unknown = scores.measureConfig?.presetFor?.[scores.viewportClass];
    name = typeof declared === 'string' ? declared : 'preset unknown';
  }
  return timingLabel({ engine: String(timing.engine), version: String(timing.version) }, name);
}
