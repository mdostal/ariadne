// Contract C3, the curves store (decision D1, recorded in D7): immutable CurvesFile versions and the
// `current` pointer. Format: docs/measure.md "Scoring curves".
//
// Two sources, searched in this order:
//   1. ARIADNE_HOME/curves/   scoring-curves@N.json and current.json; Epic 2's derive/accept write here.
//   2. <repo>/curves/         read-only; Epic 2's `ariadne curves export` commits accepted versions here.
//                             Its location is a root the caller supplies (ARIADNE_CURVES_REPO, read at
//                             run time by src/paths.ts curvesRepoDir()); with none there is no repo
//                             source. It is never derived from import.meta.url: the UI bundles this
//                             module, and a build-time path would point inside the standalone output.
// current.json is read only from ARIADNE_HOME/curves/. A name found in both sources must have the same
// contentHash, or every read of it is refused. The UI never writes tracked files, so nothing here
// writes the repo's curves/; the only write is setCurrent(), which tests use.
//
// This module will be imported by src/read, so it must never reach node:sqlite or src/store.ts.
//
// src/read/index.ts may export only functions that take ids, never a path or root (test/read.test.ts
// allowlist). Of this module's API:
// - May later be re-exported from src/read/index.ts (no path or root; names are validated by
//   CURVES_NAME_RE before any path is built): listCurves(), loadCurves(name), readCurrent(),
//   resolve(sel).
// - Must NEVER be re-exported from src/read/index.ts: curvesStoreAt({home, repo}) and
//   defaultCurvesDirs() (they take or expose roots), validateCurvesFile(...) (takes a file path for
//   its messages), and setCurrent(name, by) (a write; test-only).
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { canonicalJson } from '../config.ts';
import { confine, curvesRepoDir, ensurePrivateDir, homePath, writePrivateAtomic } from '../paths.ts';
import { CURVES_NAME_RE, isCurvesName, NotFoundError, readBytesIn } from '../read/validate.ts';
import type { Anchor, CurrentPointer, CurvesFile, CurvesSelection } from './curves.ts';

// The curves name validator lives with the read library's other validators (SEC MOD-4).
export { CURVES_NAME_RE, isCurvesName } from '../read/validate.ts';

/** The pointer file, in ARIADNE_HOME/curves/ only. */
export const CURRENT_FILE = 'current.json';

/** The one tree version a CurvesFile may name today. */
export const TREE_VERSION = 'basic-average@1';

/** `${QualifiedLeafId}|${ViewportClass}|${LeafScope}` with a real family, level, class and scope. */
const ANCHOR_KEY_RE = new RegExp(
  '^(items|groupings|levels|connectivity|path|accessibility|consistency|visual)\\.[A-Za-z][A-Za-z0-9]*'
  + '@(state|flow|app)\\|(desktop|tablet|mobile|custom)\\|(fold|page|whole)$',
);

/**
 * A curves file or current.json that fails validation. `message` names the file by its base name and
 * says what is wrong, with no directory, so a UI may show it; `path` is the full path, for logs.
 */
export class CurvesFileError extends Error {
  readonly code = 'corrupt-curves';
  constructor(readonly path: string, why: string) {
    super(`${basename(path)}: ${why}`);
  }
}

/**
 * The same curves name in both sources with different content. `message` names the sources, not
 * their directories; `paths` holds the two full paths, for logs.
 */
export class DuplicateCurvesError extends Error {
  readonly code = 'duplicate-curves';
  constructor(readonly name: string, readonly paths: [string, string], hashes: [string, string]) {
    super(`Two different curves files are named "${name}": one in ARIADNE_HOME/curves (contentHash ${hashes[0]})`
      + ` and one in the repo curves/ (contentHash ${hashes[1]})`);
  }
}

/** N in 'scoring-curves@N[-suffix]'. */
const versionOf = (name: string): number => Number(name.match(CURVES_NAME_RE)![1]);

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** CurvesFile.contentHash: sha256 hex of the canonical JSON (keys sorted recursively, no whitespace) of `file` without contentHash. */
export function contentHashOf(file: Omit<CurvesFile, 'contentHash'> & { contentHash?: string }): string {
  const { contentHash: _contentHash, ...rest } = file;
  return sha256(canonicalJson(rest));
}

// ---------- validation ----------

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isCount = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0;

function validateAnchor(a: unknown, fail: (why: string) => never): asserts a is Anchor {
  if (!isObj(a)) fail('is not an object');
  const { curve, simple, typical } = a;
  if (curve !== 'log-normal' && curve !== 'linear-clamped') fail(`has unknown curve ${JSON.stringify(curve)}`);
  if (typeof simple !== 'number' || !Number.isFinite(simple) || typeof typical !== 'number' || !Number.isFinite(typical)) {
    fail('needs finite numbers for simple and typical');
  }
  if (curve === 'log-normal' && !(simple > 0 && simple < typical)) {
    fail(`is log-normal, which needs 0 < simple < typical (simple ${simple}, typical ${typical}); use linear-clamped`);
  }
  if (curve === 'linear-clamped' && simple === typical) fail(`is linear-clamped, which needs simple !== typical (both ${simple})`);
  if (!isObj(a.sources) || !isStrArray(a.sources.simple) || !isStrArray(a.sources.typical)) fail('needs sources {simple, typical} as string arrays');
  if (!isObj(a.n) || !isCount(a.n.simple) || !isCount(a.n.typical)) fail('needs n {simple, typical} as counts');
  if (!isObj(a.statistic) || !['median', 'p10'].includes(a.statistic.simple as string) || a.statistic.typical !== 'median') {
    fail("needs statistic {simple: 'median' | 'p10', typical: 'median'}");
  }
  if (!Array.isArray(a.flags) || !a.flags.every((f) => f === 'exemplar-thin')) fail("needs flags as an array of 'exemplar-thin'");
}

/**
 * Throws CurvesFileError (naming the file and the field, AnchorKey or hash at fault; `path` = `file`)
 * unless `v` is a valid CurvesFile stored under the name `fileName` (its file is `${fileName}.json`).
 */
export function validateCurvesFile(v: unknown, file: string, fileName: string): asserts v is CurvesFile {
  const fail = (why: string): never => {
    throw new CurvesFileError(file, why);
  };
  if (!isObj(v)) fail('is not a JSON object');
  const f = v as Record<string, unknown>;
  if (!isCurvesName(f.name)) fail(`name ${JSON.stringify(f.name)} is not a curves name (scoring-curves@N[-suffix])`);
  const name = f.name as string;
  if (name !== fileName) fail(`holds curves "${name}", so its file name must be "${name}.json"`);
  if (f.version !== versionOf(name)) fail(`version ${JSON.stringify(f.version)} does not match the name "${name}"`);
  if (f.basedOn !== null && !isCurvesName(f.basedOn)) fail('basedOn must be null or a curves name');
  if (f.treeVersion !== TREE_VERSION) fail(`treeVersion must be "${TREE_VERSION}"`);
  if (typeof f.createdAt !== 'string' || Number.isNaN(Date.parse(f.createdAt))) fail('createdAt must be an ISO 8601 timestamp');
  if (f.createdBy !== 'ariadne curves derive' && f.createdBy !== 'test') fail("createdBy must be 'ariadne curves derive' or 'test'");
  const d = f.derivation;
  if (d !== null && !(isObj(d) && isStrArray(d.from) && typeof d.rule === 'string' && typeof d.fixtureExcluded === 'boolean')) {
    fail('derivation must be null or {from: string[], rule: string, fixtureExcluded: boolean}');
  }
  if (!isObj(f.anchors)) fail('anchors must be an object');
  for (const [key, anchor] of Object.entries(f.anchors as Record<string, unknown>)) {
    if (!ANCHOR_KEY_RE.test(key)) fail(`anchor key "${key}" is not an AnchorKey (family.leaf@level|class|scope)`);
    validateAnchor(anchor, (why) => fail(`anchor "${key}" ${why}`));
  }
  if (typeof f.contentHash !== 'string') fail('contentHash is missing');
  const expected = contentHashOf(f as unknown as CurvesFile);
  if (f.contentHash !== expected) fail(`contentHash ${f.contentHash} does not match the canonical hash ${expected}`);
}

function validatePointer(v: unknown, file: string): asserts v is CurrentPointer {
  const ok = isObj(v)
    && (v.current === null || isCurvesName(v.current))
    && Array.isArray(v.history)
    && v.history.every((h) => isObj(h) && isCurvesName(h.name) && typeof h.acceptedAt === 'string' && typeof h.acceptedBy === 'string');
  if (!ok) throw new CurvesFileError(file, 'not a curves pointer {current: name | null, history: {name, acceptedAt, acceptedBy}[]}');
}

// ---------- the store ----------

/** Where the two sources are. `repo` null: no committed curves. */
export interface CurvesDirs { home: string; repo: string | null }

/**
 * ARIADNE_HOME/curves and ARIADNE_CURVES_REPO (null when unset or not an absolute path to a
 * directory), both read at call time from the environment, so either may change.
 */
export function defaultCurvesDirs(): CurvesDirs {
  return { home: homePath('curves'), repo: curvesRepoDir() };
}

/** The names of the curves files directly in `dir` (regular files only; symlinks and other files are ignored). */
function namesIn(dir: string | null): string[] {
  if (dir === null) return [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return [];
    throw e;
  }
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.json') && isCurvesName(e.name.slice(0, -'.json'.length)))
    .map((e) => e.name.slice(0, -'.json'.length));
}

function parseIn(dir: string, fileName: string): { file: string; value: unknown } | null {
  const bytes = readBytesIn(dir, fileName);
  if (bytes === null) return null;
  const file = join(dir, fileName);
  try {
    return { file, value: JSON.parse(bytes.toString('utf8')) };
  } catch (e) {
    throw new CurvesFileError(file, `not valid JSON (${(e as Error).message})`);
  }
}

function readCurvesIn(dir: string | null, name: string): CurvesFile | null {
  if (dir === null) return null;
  const parsed = parseIn(dir, `${name}.json`);
  if (parsed === null) return null;
  validateCurvesFile(parsed.value, parsed.file, name);
  return parsed.value;
}

/** The store API over `dirs`. Tests pass their own dirs; everything else uses the default functions below. */
export function curvesStoreAt(dirs: CurvesDirs) {
  /** The validated curves file `name`. Throws NotFoundError (malformed or unknown name), CurvesFileError or DuplicateCurvesError. */
  function loadCurves(name: string): CurvesFile {
    if (!isCurvesName(name)) throw new NotFoundError(`Not a curves name: ${JSON.stringify(name)}`);
    const home = readCurvesIn(dirs.home, name);
    const repo = readCurvesIn(dirs.repo, name);
    if (home && repo && home.contentHash !== repo.contentHash) {
      throw new DuplicateCurvesError(
        name,
        [join(dirs.home, `${name}.json`), join(dirs.repo!, `${name}.json`)],
        [home.contentHash, repo.contentHash],
      );
    }
    const found = home ?? repo;
    if (!found) throw new NotFoundError(`No curves named ${name}`);
    return found;
  }

  /** The pointer; {current: null, history: []} when current.json does not exist. */
  function readCurrent(): CurrentPointer {
    const parsed = parseIn(dirs.home, CURRENT_FILE);
    if (parsed === null) return { current: null, history: [] };
    validatePointer(parsed.value, parsed.file);
    return parsed.value;
  }

  /** Every curves version in both sources, each validated (a name listed once), in version order. */
  function listCurves(): { name: string; current: boolean }[] {
    const names = [...new Set([...namesIn(dirs.home), ...namesIn(dirs.repo)])]
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (const name of names) loadCurves(name);
    const { current } = readCurrent();
    return names.map((name) => ({ name, current: name === current }));
  }

  /** 'none' -> null; 'current' -> the pointed-to file, or null while the pointer is null; a name -> that file. */
  function resolve(sel: CurvesSelection): CurvesFile | null {
    if (sel === 'none') return null;
    if (sel === 'current') {
      const { current } = readCurrent();
      return current === null ? null : loadCurves(current);
    }
    return loadCurves(sel);
  }

  /**
   * @internal Test-only: points `current` at `name` and appends a history entry. Epic 2's
   * `curves accept` replaces it. Throws, writing nothing, when `name` does not load.
   */
  function setCurrent(name: string, by: string): CurrentPointer {
    loadCurves(name);
    if (typeof by !== 'string' || by.length === 0) throw new TypeError('setCurrent needs a non-empty acceptedBy');
    const prev = readCurrent();
    const next: CurrentPointer = {
      current: name,
      history: [...prev.history, { name, acceptedAt: new Date().toISOString(), acceptedBy: by }],
    };
    ensurePrivateDir(dirs.home);
    writePrivateAtomic(confine(dirs.home, CURRENT_FILE), `${JSON.stringify(next, null, 2)}\n`);
    return next;
  }

  return { listCurves, loadCurves, readCurrent, resolve, setCurrent };
}

const store = (): ReturnType<typeof curvesStoreAt> => curvesStoreAt(defaultCurvesDirs());

/** C11 listCurves: every curves version in ARIADNE_HOME/curves/ and the repo's curves/, with which one is current. */
export const listCurves = (): { name: string; current: boolean }[] => store().listCurves();
/** C11 loadCurves: the validated curves file `name`. */
export const loadCurves = (name: string): CurvesFile => store().loadCurves(name);
/** The `current` pointer (ARIADNE_HOME/curves/current.json). */
export const readCurrent = (): CurrentPointer => store().readCurrent();
/** Maps a CurvesSelection to a curves file, or null for no curves. */
export const resolve = (sel: CurvesSelection): CurvesFile | null => store().resolve(sel);
/** @internal Test-only (see curvesStoreAt). */
export const setCurrent = (name: string, by: string): CurrentPointer => store().setCurrent(name, by);
