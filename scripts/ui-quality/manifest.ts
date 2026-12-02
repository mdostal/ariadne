// The view manifest loader of plan ui-quality-passes (contracts C1 and C15; owner: view-manifest).
//
// This file is the only reader of scenarios/ui-quality/views/*.yaml and scenarios/ui-quality/sizes.yaml.
// Capture, the scenario generator, the Playwright sweeps, the performance scripts and the scorecard
// import it; nothing else parses those files.
//
// A view entry (C1), one file per view, named <id>.yaml, with exactly these keys:
//   schema        1. A reader rejects any other value.
//   id            one of the 18 VIEW_IDS below; equals the file name without .yaml.
//   kind          route | viewer | guide.
//   source        the repository file that renders the view. For a route entry it is one of the route
//                 files (ui/app/**/page.tsx or ui/app/not-found.tsx); routeWalk() matches route files to
//                 entries by this path.
//   route         a path template whose {name} parts are seed-index params (snapshotId, setId,
//                 stateId, flowId, target, id); fillRoute() fills it. For viewer and guide entries it is
//                 the path under the instance URL of their kind in the sandbox state file (C6).
//   seed          a set name in the seed index (C16).
//   page_states   a map from a state name to the seed-index key "<id>.<state name>".
//   primary       the selector check 11 treats as the primary content.
//   scroll_stops  fractions from 0 to 1, starting with 0, increasing. Stop f is the scroll position
//                 f x (scrollHeight - clientHeight); in file names and judge reports a stop is its index.
//   sizes         size ids of the sizes table (C15).
//   checks        the numbered clean checks (1 to 11) in the view's gate.
//   tests         the gate's test ids (keyboard, tree, modes). Required non-empty for a route entry.
//   exceptions    a list of { check, selector, rule, mirror }; rule is a key of exception_rules in the
//                 thresholds file (C9); mirror names the selector measured in the excepted target's place.
//   budgets       budget ids of scripts/perf/budgets.json (C11).
// There is no personas key: the rubric's applicability table (C2) alone says which persona sees which
// view, and an entry with one is rejected. Any other unknown key is rejected too. A field added later
// is optional with a default; any other change bumps schema (the version rule, outline section 2.1).
//
// The sizes table (C15): schema 1 and a sizes map from id to { width, height, scale, touch }.
//
// What a gate covers and where a check runs (C1): a view's gate is the checks in `checks`, the tests in
// `tests` and each budget in `budgets` (gateOf). A check runs at the sizes the thresholds file's
// check_sizes gives for it ("check-<n>"), and where that file is silent, at every size the entry lists
// (sizesForCheck).
//
// Cross-references. Size ids are checked against the sizes table on every load, and an unknown one is
// rejected. Page-state keys are checked against the seed index (C16: sets.<seed>.<key>), exception
// rules against the thresholds file's exception_rules (C9), and budget ids against budgets.json (C11).
// Their target files do not exist when this loader lands, so each is optional: crossReferences()
// reports every reference as "valid", "invalid" or "not yet checkable", and a reference whose target
// file was not passed or does not exist is "not yet checkable", never "valid". When a thresholds file is
// passed and exists, an exception rule that is not one of its keys is rejected at load, as a size id is.
//
// Parser rules (SEC MIN-3): js-yaml at an exact version, its default schema, no custom tag, and no
// file over 64 KiB is read.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SCHEMA, load } from 'js-yaml';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MANIFEST_DIR = join(REPO_ROOT, 'scenarios', 'ui-quality');
export const VIEWS_DIR = join(MANIFEST_DIR, 'views');
export const SIZES_PATH = join(MANIFEST_DIR, 'sizes.yaml');
export const THRESHOLDS_PATH = join(MANIFEST_DIR, 'thresholds.yaml');
export const BUDGETS_PATH = join(REPO_ROOT, 'scripts', 'perf', 'budgets.json');
export const UI_APP_DIR = join(REPO_ROOT, 'ui', 'app');

/** No manifest, sizes or thresholds file larger than this is read (SEC MIN-3). */
export const MAX_FILE_BYTES = 64 * 1024;

export const VIEW_IDS = [
  'home', 'set', 'features', 'flows-table', 'flow-detail', 'suggestions', 'viewport-compare', 'states-table',
  'state-detail', 'app-overview', 'app-graph', 'progress', 'job', 'priorities', 'not-found',
  'viewer-graph', 'viewer-table', 'guide-card',
] as const;
export type ViewId = (typeof VIEW_IDS)[number];
export type ViewKind = 'route' | 'viewer' | 'guide';
export const VIEW_KINDS: readonly ViewKind[] = ['route', 'viewer', 'guide'];
/** The route parameters a seed-index entry can carry (C16). */
export const ROUTE_PARAMS = ['snapshotId', 'setId', 'stateId', 'flowId', 'target', 'id'] as const;
export const CHECK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

const ENTRY_KEYS = [
  'schema', 'id', 'kind', 'source', 'route', 'seed', 'page_states', 'primary', 'scroll_stops', 'sizes',
  'checks', 'tests', 'exceptions', 'budgets',
] as const;
const EXCEPTION_KEYS = ['check', 'selector', 'rule', 'mirror'] as const;
const SIZE_KEYS = ['width', 'height', 'scale', 'touch'] as const;
const NAME_RE = /^[a-z][a-z0-9-]*$/;
const TEST_ID_RE = /^[a-z][a-z0-9.-]*$/;

export interface ViewException { check: number; selector: string; rule: string; mirror: string }

export interface ViewEntry {
  schema: 1;
  id: ViewId;
  kind: ViewKind;
  source: string;
  route: string;
  seed: string;
  page_states: Record<string, string>;
  primary: string;
  scroll_stops: number[];
  sizes: string[];
  checks: number[];
  tests: string[];
  exceptions: ViewException[];
  budgets: string[];
}

/** One size of C15, resolved; this is the shape the capture index records under `sizes` (C5). */
export interface Size { width: number; height: number; scale: number; touch: boolean }
export type SizesTable = Record<string, Size>;

export interface Thresholds { exceptionRules: Set<string>; checkSizes: Record<string, string[]> }

export type RefKind = 'size' | 'page-state' | 'exception-rule' | 'budget';
export type RefStatus = 'valid' | 'invalid' | 'not yet checkable';
export interface CrossReference { view: string; kind: RefKind; ref: string; status: RefStatus; reason?: string }

export interface ManifestOptions {
  viewsDir?: string;
  sizesPath?: string;
  /** The seed index (C16). Not passed or missing: page-state keys are "not yet checkable". */
  seedIndexPath?: string;
  /** The thresholds file (C9). Not passed or missing: exception rules are "not yet checkable". */
  thresholdsPath?: string;
  /** The budgets file (C11). Not passed or missing: budget ids are "not yet checkable". */
  budgetsPath?: string;
}

export interface Manifest {
  entries: ViewEntry[];
  sizes: SizesTable;
  report: CrossReference[];
  /** SHA-256 over sizes.yaml and the view files (see manifestSha256); the capture index records it. */
  sha256: string;
}

/** A file the loader refuses, with the file (repository-relative where it can be) and the reason. */
export class ManifestError extends Error {
  constructor(
    readonly file: string,
    readonly reason: string,
  ) {
    super(`${file}: ${reason}`);
    this.name = 'ManifestError';
  }
}

function shown(path: string): string {
  const rel = relative(REPO_ROOT, path);
  return rel.startsWith('..') || rel === '' ? path : rel.split(sep).join('/');
}

function readBounded(path: string): Buffer {
  const size = statSync(path).size;
  if (size > MAX_FILE_BYTES) throw new ManifestError(shown(path), `file is ${size} bytes, over the ${MAX_FILE_BYTES}-byte (64 KiB) limit`);
  return readFileSync(path);
}

/** Parses one YAML file with the parser's default schema and no custom tag. */
function readYaml(path: string): unknown {
  const text = readBounded(path).toString('utf8');
  try {
    return load(text, { schema: DEFAULT_SCHEMA, filename: shown(path) });
  } catch (e) {
    throw new ManifestError(shown(path), `not valid YAML: ${(e as Error).message.split('\n')[0]}`);
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new ManifestError(shown(path), `not valid JSON: ${(e as Error).message}`);
  }
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function strictKeys(file: string, where: string, obj: Record<string, unknown>, allowed: readonly string[]): void {
  for (const k of Object.keys(obj)) {
    if (k === 'personas' && where === 'entry') {
      throw new ManifestError(file, 'has a personas key; personas are not listed in a view entry (C2 alone says which persona sees which view)');
    }
    if (!allowed.includes(k)) throw new ManifestError(file, `unknown key "${k}"${where === 'entry' ? '' : ` in ${where}`}`);
  }
  for (const k of allowed) if (!(k in obj)) throw new ManifestError(file, `missing key "${k}"${where === 'entry' ? '' : ` in ${where}`}`);
}

function checkSchema(file: string, doc: Record<string, unknown>): void {
  if (doc.schema !== 1) throw new ManifestError(file, `unknown schema ${JSON.stringify(doc.schema)}; this reader knows schema 1`);
}

function uniqueList<T>(file: string, key: string, v: unknown, item: (x: unknown) => x is T, what: string, nonEmpty: boolean): T[] {
  if (!Array.isArray(v)) throw new ManifestError(file, `${key} is not a list`);
  if (nonEmpty && v.length === 0) throw new ManifestError(file, `${key} is empty`);
  const seen = new Set<unknown>();
  for (const x of v) {
    if (!item(x)) throw new ManifestError(file, `${key} holds ${JSON.stringify(x)}, which is not ${what}`);
    if (seen.has(x)) throw new ManifestError(file, `${key} lists ${JSON.stringify(x)} twice`);
    seen.add(x);
  }
  return v as T[];
}

const isCheck = (x: unknown): x is number => typeof x === 'number' && (CHECK_NUMBERS as readonly number[]).includes(x);
const isName = (x: unknown): x is string => typeof x === 'string' && NAME_RE.test(x);
const isTestId = (x: unknown): x is string => typeof x === 'string' && TEST_ID_RE.test(x);

/** Loads and validates the sizes table (C15). */
export function loadSizes(path: string = SIZES_PATH): SizesTable {
  const file = shown(path);
  const doc = readYaml(path);
  if (!isMap(doc)) throw new ManifestError(file, 'is not a mapping');
  strictKeys(file, 'sizes table', doc, ['schema', 'sizes']);
  checkSchema(file, doc);
  if (!isMap(doc.sizes) || Object.keys(doc.sizes).length === 0) throw new ManifestError(file, 'sizes is not a non-empty mapping');
  const out: SizesTable = {};
  for (const [id, v] of Object.entries(doc.sizes)) {
    if (!NAME_RE.test(id)) throw new ManifestError(file, `size id "${id}" is not a lower-case name`);
    if (!isMap(v)) throw new ManifestError(file, `size "${id}" is not a mapping`);
    strictKeys(file, `size "${id}"`, v, SIZE_KEYS);
    for (const k of ['width', 'height'] as const) {
      if (!Number.isInteger(v[k]) || (v[k] as number) <= 0) throw new ManifestError(file, `size "${id}" ${k} is not a positive integer`);
    }
    if (typeof v.scale !== 'number' || !(v.scale > 0)) throw new ManifestError(file, `size "${id}" scale is not a positive number`);
    if (typeof v.touch !== 'boolean') throw new ManifestError(file, `size "${id}" touch is not true or false`);
    out[id] = { width: v.width as number, height: v.height as number, scale: v.scale, touch: v.touch };
  }
  return out;
}

/** Reads the exception rules and check sizes of a thresholds file (C9); null when it does not exist. */
export function loadThresholds(path: string | undefined): Thresholds | null {
  if (path === undefined || !existsSync(path)) return null;
  const file = shown(path);
  const doc = readYaml(path);
  if (!isMap(doc)) throw new ManifestError(file, 'is not a mapping');
  checkSchema(file, doc);
  if (!isMap(doc.exception_rules)) throw new ManifestError(file, 'exception_rules is not a mapping');
  const checkSizes: Record<string, string[]> = {};
  if (doc.check_sizes !== undefined) {
    if (!isMap(doc.check_sizes)) throw new ManifestError(file, 'check_sizes is not a mapping');
    for (const [k, v] of Object.entries(doc.check_sizes)) checkSizes[k] = uniqueList(file, `check_sizes.${k}`, v, isName, 'a size id', true);
  }
  return { exceptionRules: new Set(Object.keys(doc.exception_rules)), checkSizes };
}

/** The page-state keys per seed set of a seed index (C16); null when it does not exist. */
function loadSeedIndex(path: string | undefined): Map<string, Set<string>> | null {
  if (path === undefined || !existsSync(path)) return null;
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new ManifestError(file, 'is not an object');
  checkSchema(file, doc);
  if (!isMap(doc.sets)) throw new ManifestError(file, 'sets is not an object');
  const out = new Map<string, Set<string>>();
  for (const [name, keys] of Object.entries(doc.sets)) {
    if (!isMap(keys)) throw new ManifestError(file, `sets.${name} is not an object`);
    out.set(name, new Set(Object.keys(keys)));
  }
  return out;
}

/** The budget ids of a budgets file (C11); null when it does not exist. */
function loadBudgetIds(path: string | undefined): Set<string> | null {
  if (path === undefined || !existsSync(path)) return null;
  const file = shown(path);
  const doc = readJson(path);
  if (!isMap(doc)) throw new ManifestError(file, 'is not an object');
  checkSchema(file, doc);
  if (!Array.isArray(doc.budgets)) throw new ManifestError(file, 'budgets is not a list');
  const ids = new Set<string>();
  for (const b of doc.budgets) {
    if (!isMap(b) || !isText(b.id)) throw new ManifestError(file, 'a budget row has no id');
    ids.add(b.id);
  }
  return ids;
}

function validateEntry(file: string, stem: string, doc: unknown, sizes: SizesTable, thresholds: Thresholds | null): ViewEntry {
  if (!isMap(doc)) throw new ManifestError(file, 'is not a mapping');
  strictKeys(file, 'entry', doc, ENTRY_KEYS);
  checkSchema(file, doc);
  const id = doc.id;
  if (typeof id !== 'string' || !(VIEW_IDS as readonly string[]).includes(id)) throw new ManifestError(file, `unknown view id ${JSON.stringify(id)}`);
  if (id !== stem) throw new ManifestError(file, `id "${id}" does not match the file name ${stem}.yaml`);
  if (!(VIEW_KINDS as readonly unknown[]).includes(doc.kind)) throw new ManifestError(file, `kind ${JSON.stringify(doc.kind)} is not route, viewer or guide`);
  const kind = doc.kind as ViewKind;
  if (!isText(doc.source) || doc.source.startsWith('/') || doc.source.split('/').includes('..') || doc.source.includes('\\')) {
    throw new ManifestError(file, 'source is not a repository-relative path');
  }
  if (!isText(doc.route) || !doc.route.startsWith('/')) throw new ManifestError(file, 'route is not a path starting with /');
  for (const name of routeParams(doc.route)) {
    if (!(ROUTE_PARAMS as readonly string[]).includes(name)) throw new ManifestError(file, `route names the unknown param {${name}}`);
  }
  if (!isName(doc.seed)) throw new ManifestError(file, 'seed is not a set name');
  if (!isMap(doc.page_states) || Object.keys(doc.page_states).length === 0) throw new ManifestError(file, 'page_states is not a non-empty map');
  for (const [state, key] of Object.entries(doc.page_states)) {
    if (!NAME_RE.test(state)) throw new ManifestError(file, `page state "${state}" is not a lower-case name`);
    if (key !== `${id}.${state}`) throw new ManifestError(file, `page state "${state}" maps to ${JSON.stringify(key)}, not the seed-index key "${id}.${state}"`);
  }
  if (!isText(doc.primary)) throw new ManifestError(file, 'primary is not a non-empty selector');
  const stops = doc.scroll_stops;
  if (!Array.isArray(stops) || stops.length === 0) throw new ManifestError(file, 'scroll_stops is not a non-empty list');
  stops.forEach((f, i) => {
    if (typeof f !== 'number' || !(f >= 0 && f <= 1)) throw new ManifestError(file, `scroll stop ${JSON.stringify(f)} is not a fraction from 0 to 1`);
    if (i === 0 && f !== 0) throw new ManifestError(file, 'scroll_stops does not start with 0');
    if (i > 0 && f <= (stops[i - 1] as number)) throw new ManifestError(file, 'scroll_stops is not increasing');
  });
  const sizeIds = uniqueList(file, 'sizes', doc.sizes, isName, 'a size id', true);
  for (const s of sizeIds) if (!(s in sizes)) throw new ManifestError(file, `unknown size "${s}"; size ids come only from sizes.yaml`);
  const checks = uniqueList(file, 'checks', doc.checks, isCheck, 'a check number from 1 to 11', true);
  const tests = uniqueList(file, 'tests', doc.tests, isTestId, 'a test id', kind === 'route');
  if (!Array.isArray(doc.exceptions)) throw new ManifestError(file, 'exceptions is not a list');
  const exceptions = doc.exceptions.map((x, i): ViewException => {
    if (!isMap(x)) throw new ManifestError(file, `exception ${i} is not a mapping`);
    strictKeys(file, `exception ${i}`, x, EXCEPTION_KEYS);
    if (!isCheck(x.check) || !checks.includes(x.check)) throw new ManifestError(file, `exception ${i} names check ${JSON.stringify(x.check)}, which the entry does not list`);
    if (!isText(x.selector) || !isText(x.mirror)) throw new ManifestError(file, `exception ${i} has an empty selector or mirror`);
    if (!isName(x.rule)) throw new ManifestError(file, `exception ${i} rule is not a name`);
    if (thresholds && !thresholds.exceptionRules.has(x.rule)) {
      throw new ManifestError(file, `exception ${i} names the unknown rule "${x.rule}", which is not a key of exception_rules in the thresholds file`);
    }
    return { check: x.check, selector: x.selector, rule: x.rule, mirror: x.mirror };
  });
  const budgets = uniqueList(file, 'budgets', doc.budgets, isName, 'a budget id', false);
  return {
    schema: 1, id: id as ViewId, kind, source: doc.source, route: doc.route, seed: doc.seed,
    page_states: { ...(doc.page_states as Record<string, string>) }, primary: doc.primary,
    scroll_stops: stops as number[], sizes: sizeIds, checks, tests, exceptions, budgets,
  };
}

/** The view files of a views folder, sorted by name. */
function viewFiles(viewsDir: string): string[] {
  return readdirSync(viewsDir).filter((n) => n.endsWith('.yaml')).sort();
}

/**
 * Loads and validates every view file. Rejects (throws ManifestError naming the file and the reason) an
 * unknown or missing key, a personas key, a schema other than 1, an unknown size id, a file over 64 KiB,
 * an id that is not one of the 18 or does not match its file name, a missing view, and, when
 * `thresholdsPath` names an existing file, an exception rule that is not one of its exception_rules.
 */
export function loadViews(opts: { viewsDir?: string; sizes?: SizesTable; thresholdsPath?: string } = {}): ViewEntry[] {
  const viewsDir = opts.viewsDir ?? VIEWS_DIR;
  const sizes = opts.sizes ?? loadSizes();
  const thresholds = loadThresholds(opts.thresholdsPath);
  const names = readdirSync(viewsDir);
  for (const n of names) if (!n.endsWith('.yaml')) throw new ManifestError(shown(join(viewsDir, n)), 'is not a .yaml view file');
  const entries = viewFiles(viewsDir).map((n) => {
    const path = join(viewsDir, n);
    return validateEntry(shown(path), n.slice(0, -'.yaml'.length), readYaml(path), sizes, thresholds);
  });
  const have = new Set(entries.map((e) => e.id));
  const missing = VIEW_IDS.filter((v) => !have.has(v));
  if (missing.length > 0) throw new ManifestError(shown(viewsDir), `no file for the view(s) ${missing.join(', ')}`);
  return entries;
}

/**
 * Reports every cross-reference of `entries`: each size id against the sizes table, each page-state key
 * against the seed index under the entry's seed set, each exception rule against the thresholds file,
 * each budget id against the budgets file. A target file not passed or missing gives "not yet
 * checkable"; nothing is reported "valid" without its target file.
 */
export function crossReferences(entries: ViewEntry[], opts: { sizes: SizesTable; seedIndexPath?: string; thresholdsPath?: string; budgetsPath?: string }): CrossReference[] {
  const seed = loadSeedIndex(opts.seedIndexPath);
  const thresholds = loadThresholds(opts.thresholdsPath);
  const budgets = loadBudgetIds(opts.budgetsPath);
  const out: CrossReference[] = [];
  const pending = (what: string) => `no ${what} file to check against yet`;
  for (const e of entries) {
    for (const s of e.sizes) {
      out.push(s in opts.sizes ? { view: e.id, kind: 'size', ref: s, status: 'valid' } : { view: e.id, kind: 'size', ref: s, status: 'invalid', reason: 'not in sizes.yaml' });
    }
    for (const key of Object.values(e.page_states)) {
      if (seed === null) out.push({ view: e.id, kind: 'page-state', ref: key, status: 'not yet checkable', reason: pending('seed index') });
      else if (seed.get(e.seed)?.has(key)) out.push({ view: e.id, kind: 'page-state', ref: key, status: 'valid' });
      else out.push({ view: e.id, kind: 'page-state', ref: key, status: 'invalid', reason: `not under sets.${e.seed} in the seed index` });
    }
    for (const x of e.exceptions) {
      if (thresholds === null) out.push({ view: e.id, kind: 'exception-rule', ref: x.rule, status: 'not yet checkable', reason: pending('thresholds') });
      else if (thresholds.exceptionRules.has(x.rule)) out.push({ view: e.id, kind: 'exception-rule', ref: x.rule, status: 'valid' });
      else out.push({ view: e.id, kind: 'exception-rule', ref: x.rule, status: 'invalid', reason: 'not a key of exception_rules' });
    }
    for (const b of e.budgets) {
      if (budgets === null) out.push({ view: e.id, kind: 'budget', ref: b, status: 'not yet checkable', reason: pending('budgets') });
      else if (budgets.has(b)) out.push({ view: e.id, kind: 'budget', ref: b, status: 'valid' });
      else out.push({ view: e.id, kind: 'budget', ref: b, status: 'invalid', reason: 'not an id in budgets.json' });
    }
  }
  return out;
}

/**
 * SHA-256 over the manifest's bytes: sizes.yaml, then every view file in name order, each as its name,
 * a NUL, its bytes and a NUL. This is the `manifest_sha256` the capture index records (C5).
 */
export function manifestSha256(opts: { viewsDir?: string; sizesPath?: string } = {}): string {
  const viewsDir = opts.viewsDir ?? VIEWS_DIR;
  const sizesPath = opts.sizesPath ?? SIZES_PATH;
  const h = createHash('sha256');
  const add = (name: string, path: string) => {
    h.update(name);
    h.update('\0');
    h.update(readBounded(path));
    h.update('\0');
  };
  add('sizes.yaml', sizesPath);
  for (const n of viewFiles(viewsDir)) add(`views/${n}`, join(viewsDir, n));
  return h.digest('hex');
}

/** Loads the whole manifest: sizes, views, the cross-reference report and the manifest hash. */
export function loadManifest(opts: ManifestOptions = {}): Manifest {
  const sizes = loadSizes(opts.sizesPath);
  const entries = loadViews({ viewsDir: opts.viewsDir, sizes, thresholdsPath: opts.thresholdsPath });
  const report = crossReferences(entries, { sizes, seedIndexPath: opts.seedIndexPath, thresholdsPath: opts.thresholdsPath, budgetsPath: opts.budgetsPath });
  return { entries, sizes, report, sha256: manifestSha256({ viewsDir: opts.viewsDir, sizesPath: opts.sizesPath }) };
}

/** The {name} parts of a route template, in order. */
export function routeParams(template: string): string[] {
  return [...template.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
}

/** Fills a route template from seed-index params; each value is URI-encoded. A missing param throws. */
export function fillRoute(template: string, params: Record<string, string>): string {
  return template.replace(/\{([^{}]*)\}/g, (_, name: string) => {
    const v = params[name];
    if (typeof v !== 'string' || v === '') throw new Error(`route ${template}: no value for the param {${name}}`);
    return encodeURIComponent(v);
  });
}

/** The resolved sizes of an entry, in its order. */
export function sizesOf(entry: ViewEntry, sizes: SizesTable): Record<string, Size> {
  return Object.fromEntries(entry.sizes.map((s) => [s, sizes[s]]));
}

/** What a view's gate covers (C1): its checks, its tests and each of its budgets. */
export function gateOf(entry: ViewEntry): { checks: number[]; tests: string[]; budgets: string[] } {
  return { checks: [...entry.checks], tests: [...entry.tests], budgets: [...entry.budgets] };
}

/** Where a check runs (C1): at the sizes the thresholds file's check_sizes gives, else every size the entry lists. */
export function sizesForCheck(entry: ViewEntry, check: number, thresholds: Thresholds | null): string[] {
  return thresholds?.checkSizes[`check-${check}`] ?? [...entry.sizes];
}

/**
 * The route files under a ui/app folder, as repository paths: every page.tsx below it and not-found.tsx
 * at its top. `prefix` is the repository path of `appDir` (a scratch copy is walked under the same name).
 */
export function routeFiles(appDir: string = UI_APP_DIR, prefix = 'ui/app'): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    for (const name of readdirSync(dir).sort()) {
      if (name === 'node_modules') continue;
      const p = join(dir, name);
      const r = rel === '' ? name : `${rel}/${name}`;
      if (statSync(p).isDirectory()) walk(p, r);
      else if (name === 'page.tsx') out.push(`${prefix}/${r}`);
    }
  };
  walk(appDir, '');
  if (existsSync(join(appDir, 'not-found.tsx'))) out.push(`${prefix}/not-found.tsx`);
  return out.sort();
}

export interface RouteWalk {
  /** Route files that are the source of no route entry. */
  unclaimed: string[];
  /** Route files that are the source of more than one route entry. */
  claimedTwice: string[];
  /** Route entries whose source is not a route file. */
  strays: { view: string; source: string }[];
}

/** Matches route files to route entries by `source`. */
export function routeWalk(entries: ViewEntry[], appDir: string = UI_APP_DIR, prefix = 'ui/app'): RouteWalk {
  const files = routeFiles(appDir, prefix);
  const routes = entries.filter((e) => e.kind === 'route');
  const count = (f: string) => routes.filter((e) => e.source === f).length;
  return {
    unclaimed: files.filter((f) => count(f) === 0),
    claimedTwice: files.filter((f) => count(f) > 1),
    strays: routes.filter((e) => !files.includes(e.source)).map((e) => ({ view: e.id, source: e.source })),
  };
}

/** Throws, naming each file, unless every route file is the source of exactly one route entry and every route entry's source is a route file. */
export function assertRouteWalk(entries: ViewEntry[], appDir: string = UI_APP_DIR, prefix = 'ui/app'): void {
  const w = routeWalk(entries, appDir, prefix);
  const problems = [
    ...w.unclaimed.map((f) => `route file ${f} has no view entry`),
    ...w.claimedTwice.map((f) => `route file ${f} is the source of more than one view entry`),
    ...w.strays.map((s) => `view ${s.view} names source ${s.source}, which is not a route file`),
  ];
  if (problems.length > 0) throw new Error(`route walk failed: ${problems.join('; ')}`);
}
