// Contract C4, config half: flow declarations, the measure config (configs/<target>.measure.json)
// and the priorities file (configs/<target>.priorities.json): types, validation, loading and
// hashMeasureConfig(). Rules: docs/flows.md.
//
// Both files are tracked config, written by a person and reviewed in git, so their patterns may use
// `{ re }` (validateTextPattern with allowRegex true). Anything read from the ARIADNE_HOME overlay
// validates its patterns with allowRegex false instead (SEC MOD-9).
//
// This module is reachable from src/read (src/measure/scores.ts imports its types), so it must never
// reach node:sqlite, src/store.ts or playwright, and must not resolve paths from its own location.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { canonicalJson, ConfigError } from '../config.ts';
import type { ViewportClass } from '../model.ts';
import { isSlug, SLUG_RE } from '../paths.ts';
import type { FeatureId } from './features.ts';            // C7, declared once in features.ts (feature-inventory)
import { validateStateMatcher, validateTextPattern, type StateMatcher, type TextPattern } from './matcher.ts';
import type { EnginePreset } from './engines/types.ts';    // C5, declared once in engines/types.ts (flows-resolve)

// ---------- C4 ----------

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

// ---------- rules ----------

/** A config flow id: a lower-case slug of words joined by single hyphens (Decision 6). */
export const FLOW_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const FLOW_ID_MAX = 64;
export const VIEWPORT_CLASSES: readonly ViewportClass[] = ['desktop', 'tablet', 'mobile', 'custom'];

const MEASURE_KEYS = ['measureConfigVersion', 'target', 'flows', 'presets', 'presetFor', 'levelsK'];
const FLOW_KEYS = ['id', 'name', 'from', 'to', 'via'];
const JOINED_KEYS = ['id', 'name', 'segments', 'seam'];
const SEGMENT_KEYS = ['role', 'config', 'from', 'to', 'via'];
const PRIORITIES_KEYS = ['prioritiesVersion', 'target', 'rules'];
const RULE_KEYS = ['match', 'weight'];

/** The most `via` stops one flow or joined segment may list (flow resolution searches one layer per stop). */
export const MAX_VIA_STOPS = 16;
/** The most segments one joined flow may list. */
export const MAX_JOINED_SEGMENTS = 8;

/** The largest absolute priority weight (rules, `--priority` flags and frontier weights): sums stay far from overflow. */
export const MAX_PRIORITY_WEIGHT = 1e6;

/** Tracked config files may hold `{ re }` patterns (SEC MOD-9). */
const TRACKED = { allowRegex: true };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(o: Record<string, unknown>, known: readonly string[], field: string): void {
  for (const k of Object.keys(o)) {
    if (!known.includes(k)) throw new ConfigError(`${field}${field ? '.' : ''}${k} is not a setting (known: ${known.join(', ')})`);
  }
}

function nonEmptyString(v: unknown, field: string): void {
  if (typeof v !== 'string' || v.trim() === '') throw new ConfigError(`${field} must be a non-empty string`);
}

function targetSlug(v: unknown, field: string): void {
  if (!isSlug(v)) throw new ConfigError(`${field} must match ${SLUG_RE.source} (got ${JSON.stringify(v)})`);
}

/** from?, to, via? of a flow or a joined-flow segment. */
function validateEnds(o: Record<string, unknown>, field: string): void {
  if (o.from !== undefined) validateStateMatcher(o.from, TRACKED, `${field}.from`);
  if (o.to === undefined) throw new ConfigError(`${field}.to is required`);
  validateStateMatcher(o.to, TRACKED, `${field}.to`);
  if (o.via !== undefined) {
    if (!Array.isArray(o.via)) throw new ConfigError(`${field}.via must be an array of matchers`);
    if (o.via.length > MAX_VIA_STOPS) throw new ConfigError(`${field}.via lists ${o.via.length} stops (at most ${MAX_VIA_STOPS})`);
    o.via.forEach((m, i) => validateStateMatcher(m, TRACKED, `${field}.via[${i}]`));
  }
}

/** True for a JoinedFlowDecl (it has `segments`), false for a FlowDecl. */
export function isJoinedFlow(f: FlowDecl | JoinedFlowDecl): f is JoinedFlowDecl {
  return 'segments' in f;
}

function validateFlow(f: unknown, field: string): void {
  if (!isPlainObject(f)) throw new ConfigError(`${field} must be an object`);
  if (typeof f.id !== 'string' || f.id.length > FLOW_ID_MAX || !FLOW_ID_RE.test(f.id)) {
    throw new ConfigError(`${field}.id must match ${FLOW_ID_RE.source} and be at most ${FLOW_ID_MAX} characters (got ${JSON.stringify(f.id)})`);
  }
  nonEmptyString(f.name, `${field}.name`);
  if ('segments' in f) {
    onlyKeys(f, JOINED_KEYS, field);
    if (!Array.isArray(f.segments) || f.segments.length < 2) throw new ConfigError(`${field}.segments must list at least 2 segments`);
    if (f.segments.length > MAX_JOINED_SEGMENTS) throw new ConfigError(`${field}.segments lists ${f.segments.length} segments (at most ${MAX_JOINED_SEGMENTS})`);
    if (f.seam !== 'role-switch') throw new ConfigError(`${field}.seam must be "role-switch" (got ${JSON.stringify(f.seam)})`);
    f.segments.forEach((s: unknown, i: number) => {
      const sf = `${field}.segments[${i}]`;
      if (!isPlainObject(s)) throw new ConfigError(`${sf} must be an object`);
      onlyKeys(s, SEGMENT_KEYS, sf);
      nonEmptyString(s.role, `${sf}.role`);
      nonEmptyString(s.config, `${sf}.config`);
      validateEnds(s, sf);
    });
    return;
  }
  onlyKeys(f, FLOW_KEYS, field);
  validateEnds(f, field);
}

/**
 * Throws ConfigError naming the field unless `mc` is a valid MeasureConfig: measureConfigVersion 1;
 * target a slug; flows an array of FlowDecl / JoinedFlowDecl with unique slug ids (a joined flow has
 * 2 to MAX_JOINED_SEGMENTS segments and seam 'role-switch'; `via` lists at most MAX_VIA_STOPS stops);
 * every matcher valid, `{ re }` allowed (tracked file);
 * presets an object of objects (their shape is C5's); presetFor naming a preset for each of the four
 * ViewportClass values; levelsK an integer >= 1. Unknown keys are refused, so a typo never silently
 * drops a condition. Returns `mc` typed.
 */
export function validateMeasureConfig(mc: unknown): MeasureConfig {
  if (!isPlainObject(mc)) throw new ConfigError('measure config must be a JSON object');
  onlyKeys(mc, MEASURE_KEYS, '');
  if (mc.measureConfigVersion !== 1) throw new ConfigError(`measureConfigVersion must be 1 (got ${JSON.stringify(mc.measureConfigVersion)})`);
  targetSlug(mc.target, 'target');
  if (!Array.isArray(mc.flows)) throw new ConfigError('flows must be an array');
  const ids = new Set<string>();
  mc.flows.forEach((f: unknown, i: number) => {
    validateFlow(f, `flows[${i}]`);
    const id = (f as FlowDecl).id;
    if (ids.has(id)) throw new ConfigError(`flows[${i}].id "${id}" is a duplicate (flow ids are unique per target)`);
    ids.add(id);
  });
  if (!isPlainObject(mc.presets)) throw new ConfigError('presets must be an object of engine presets');
  for (const [k, v] of Object.entries(mc.presets)) {
    if (!isPlainObject(v)) throw new ConfigError(`presets.${k} must be an object`);
  }
  if (!isPlainObject(mc.presetFor)) throw new ConfigError(`presetFor must map ${VIEWPORT_CLASSES.join(', ')} to a preset name`);
  onlyKeys(mc.presetFor, VIEWPORT_CLASSES, 'presetFor');
  for (const c of VIEWPORT_CLASSES) {
    if (!(c in mc.presetFor)) throw new ConfigError(`presetFor.${c} is missing (presetFor names a preset for every viewport class)`);
    nonEmptyString(mc.presetFor[c], `presetFor.${c}`);
  }
  if (typeof mc.levelsK !== 'number' || !Number.isInteger(mc.levelsK) || mc.levelsK < 1) {
    throw new ConfigError(`levelsK must be an integer >= 1 (got ${JSON.stringify(mc.levelsK)})`);
  }
  return mc as unknown as MeasureConfig;
}

/**
 * Throws ConfigError naming the field unless `pf` is a valid PrioritiesFile: prioritiesVersion 1;
 * target a slug; rules an array of `{ match: { route } | { feature }, weight }` with exactly one
 * match key, a valid route pattern (`{ re }` allowed: tracked file) or a non-empty feature id, and a
 * finite weight within +-MAX_PRIORITY_WEIGHT (it may be negative). Returns `pf` typed.
 */
export function validatePriorities(pf: unknown): PrioritiesFile {
  if (!isPlainObject(pf)) throw new ConfigError('priorities file must be a JSON object');
  onlyKeys(pf, PRIORITIES_KEYS, '');
  if (pf.prioritiesVersion !== 1) throw new ConfigError(`prioritiesVersion must be 1 (got ${JSON.stringify(pf.prioritiesVersion)})`);
  targetSlug(pf.target, 'target');
  if (!Array.isArray(pf.rules)) throw new ConfigError('rules must be an array');
  pf.rules.forEach((r: unknown, i: number) => {
    const field = `rules[${i}]`;
    if (!isPlainObject(r)) throw new ConfigError(`${field} must be an object`);
    onlyKeys(r, RULE_KEYS, field);
    const m = r.match;
    if (!isPlainObject(m) || Object.keys(m).length !== 1 || !('route' in m || 'feature' in m)) {
      throw new ConfigError(`${field}.match must be { route } or { feature }`);
    }
    if ('route' in m) validateTextPattern(m.route, TRACKED, `${field}.match.route`);
    else nonEmptyString(m.feature, `${field}.match.feature`);
    if (typeof r.weight !== 'number' || !Number.isFinite(r.weight)) {
      throw new ConfigError(`${field}.weight must be a finite number (got ${JSON.stringify(r.weight) ?? String(r.weight)})`);
    }
    if (Math.abs(r.weight) > MAX_PRIORITY_WEIGHT) throw new ConfigError(`${field}.weight must be between -${MAX_PRIORITY_WEIGHT} and ${MAX_PRIORITY_WEIGHT} (got ${r.weight})`);
  });
  return pf as unknown as PrioritiesFile;
}

function readJson(path: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new ConfigError(`Cannot read ${what} ${path}: ${(e as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${what} ${path} is not valid JSON: ${(e as Error).message}`);
  }
}

/** Reads and validates a measure config file (tracked config: `{ re }` allowed). Errors are ConfigError, prefixed with the path. */
export function loadMeasureConfig(path: string): MeasureConfig {
  const raw = readJson(path, 'measure config');
  try {
    return validateMeasureConfig(raw);
  } catch (e) {
    if (e instanceof ConfigError) throw new ConfigError(`Invalid measure config ${path}: ${e.message}`);
    throw e;
  }
}

/** Reads and validates a priorities file (tracked config: `{ re }` allowed). Errors are ConfigError, prefixed with the path. */
export function loadPriorities(path: string): PrioritiesFile {
  const raw = readJson(path, 'priorities file');
  try {
    return validatePriorities(raw);
  } catch (e) {
    if (e instanceof ConfigError) throw new ConfigError(`Invalid priorities file ${path}: ${e.message}`);
    throw e;
  }
}

/**
 * The measure config files measure looks for when no `--measure-config` is given, in the order it
 * tries them (measureConfigFor in src/measure/index.ts takes the first that exists):
 * `<dir of the crawl config>/<target>.measure.json` (only for an absolute crawl config path, the one a
 * crawl set's set.json records), then `<configsDir>/<target>.measure.json`. None for a target that is
 * not a slug. `ariadne flows rename` checks every one of them for a clash, so the two never drift.
 * Pure: builds paths, reads nothing.
 */
export function measureConfigCandidates(target: string, configsDir: string | null | undefined, crawlConfigPath: string | null): string[] {
  if (!isSlug(target)) return [];
  const name = `${target}.measure.json`;
  const out: string[] = [];
  if (crawlConfigPath !== null && isAbsolute(crawlConfigPath)) out.push(join(dirname(crawlConfigPath), name));
  if (configsDir != null) out.push(join(resolve(configsDir), name));
  return out;
}

// ---------- overlay-accepted flows (flows-accept-cli) ----------

/**
 * `fileFlows` followed by the target overlay's accepted flows (`accepted`: plain FlowDecls, C4 fields
 * only, as overlayFlows() in src/crawl/overlay-format.ts gives them), in overlay order. A file flow
 * wins on an equal id: the accepted flow with that id is left out (the crawler's walked flows dedupe
 * the same way), so `ariadne flows export` followed by a measure counts each flow once. Pure.
 */
export function withAcceptedFlows(fileFlows: readonly (FlowDecl | JoinedFlowDecl)[], accepted: readonly FlowDecl[]): (FlowDecl | JoinedFlowDecl)[] {
  const ids = new Set(fileFlows.map((f) => f.id));
  const out: (FlowDecl | JoinedFlowDecl)[] = [...fileFlows];
  for (const f of accepted) {
    if (ids.has(f.id)) continue;
    ids.add(f.id);
    out.push(f);
  }
  return out;
}

/**
 * Snapshot.measureConfigHash: sha256 (hex) of canonicalJson() of the measure config's six C4 fields.
 * It equals measureConfigHash() in src/measure/scores.ts for the ResolvedMeasureConfig built from the
 * same config (that one drops only sourcePath), so scores.json staleness compares like with like.
 */
export function hashMeasureConfig(mc: MeasureConfig): string {
  const { measureConfigVersion, target, flows, presets, presetFor, levelsK } = mc;
  return createHash('sha256').update(canonicalJson({ measureConfigVersion, target, flows, presets, presetFor, levelsK })).digest('hex');
}
