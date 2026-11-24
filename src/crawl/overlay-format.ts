// Contract C6, overlay half, read side: the Overlay type, its limits and validation, parsing,
// overlayHash, and the confined read of ARIADNE_HOME/targets/<target>/overlay.json. Rules, writers
// and overlay.lock: src/crawl/overlay.ts, which re-exports everything here.
//
// The file is user-writable input, so it is validated strictly on every read: unknown keys are
// refused (so no safety key, start URL or allowed origin can ride in it), its target must be the
// directory's, it is at most MAX_OVERLAY_BYTES, and its patterns follow the tracked-config rules
// minus `{ re }` (validateTextPattern with allowRegex false, SEC MOD-9). No path from it is ever opened.
//
// src/read imports this module (loadOverlay), so it holds no writer and no lock: it must never reach
// src/lock.ts, src/store.ts, the crawler, node:sqlite or Playwright (test/read.test.ts and
// test/crawl-set.test.ts walk the imports).
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalJson, ConfigError } from '../config.ts';
import type { PriorityRule } from './frontier.ts';
import { FLOW_ID_MAX, FLOW_ID_RE, type FlowDecl } from '../measure/config.ts';
import { validateStateMatcher, validateTextPattern } from '../measure/matcher.ts';
import { ariadneHome, homePath, isSlug, PathEscapeError, SLUG_RE } from '../paths.ts';
import { openIn, resolveIn } from '../read/validate.ts';

// ---------- C6 (verbatim) ----------

export interface Overlay {                 // ARIADNE_HOME/targets/<target>/overlay.json (uncommitted)
  overlayVersion: 1; target: string; updatedAt: string;
  priorities: { id: string; match: PriorityRule['match']; weight: number;
                source: 'cli' | 'ui'; at: string }[];
  acceptedFlows: (FlowDecl & { fromSuggestion: string | null; priority: number | null; acceptedAt: string })[];
                                           // from a suggestion: id = `sugg-${suggestionId.slice(0, 8)}`
  suggestionStatus: Record<string, { status: 'accepted' | 'rejected'; priority: number | null; at: string }>;
}

export type OverlayPriority = Overlay['priorities'][number];
export type PriorityMatch = OverlayPriority['match'];

// ---------- limits ----------

export const OVERLAY_VERSION = 1;
/** The largest overlay.json read or written, in bytes. */
export const MAX_OVERLAY_BYTES = 1024 * 1024;
/** The most priority entries, accepted flows and suggestion statuses one overlay holds (each). */
export const MAX_OVERLAY_ENTRIES = 1000;
/** The longest priority route pattern, in characters (shorter than tracked config's MAX_PATTERN_LENGTH). */
export const MAX_OVERLAY_PATTERN = 200;
/** The most '*' a priority route pattern may hold, counted as written (consecutive ones too). */
export const MAX_OVERLAY_STARS = 8;
/** The largest absolute overlay priority weight (tracked files allow up to MAX_PRIORITY_WEIGHT). */
export const MAX_OVERLAY_WEIGHT = 1000;
/** The longest feature id of a `{ feature }` priority, in characters. */
export const MAX_OVERLAY_FEATURE = 300;
/** A priority entry id: 'p-' + the first 8 hex of sha256(canonicalJson(match)). */
export const PRIORITY_ID_RE = /^p-[0-9a-f]{8}$/;
/** A suggestion id (C6): the first 16 hex of a sha256. */
const SUGGESTION_ID_RE = /^[0-9a-f]{16}$/;
/** Control characters (C0, DEL, C1) and invisible format characters (Unicode Cf: U+200B, U+202E, ...). */
const CONTROL_RE = /[\p{Cc}\p{Cf}]/u;
/** A decimal number: optional sign, digits with an optional fraction (or a bare fraction), optional exponent. */
const WEIGHT_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

const OVERLAY_KEYS = ['overlayVersion', 'target', 'updatedAt', 'priorities', 'acceptedFlows', 'suggestionStatus'];
const PRIORITY_KEYS = ['id', 'match', 'weight', 'source', 'at'];
const FLOW_KEYS = ['id', 'name', 'from', 'to', 'via', 'fromSuggestion', 'priority', 'acceptedAt'];
const STATUS_KEYS = ['status', 'priority', 'at'];
const MAX_VIA = 16;
const MAX_TEXT = 300;

/** A refused overlay or overlay input. The CLI reports it as 'invalid-config' (exit 2). */
export class OverlayError extends ConfigError {}

/** overlay.json has an overlayVersion this code does not read (a newer Ariadne wrote it). */
export class UnsupportedOverlayError extends OverlayError {}

/** overlay.json kept being replaced (a writer's rename) while it was read: transient, try again later. */
export class OverlayBusyError extends Error {}

// ---------- validation ----------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(o: Record<string, unknown>, known: readonly string[], field: string): void {
  for (const k of Object.keys(o)) {
    if (!known.includes(k)) throw new OverlayError(`${field}.${k} is not an overlay field (known: ${known.join(', ')})`);
  }
}

/** A string of 1..max characters with no control character. */
function boundedText(v: unknown, max: number, field: string): asserts v is string {
  if (typeof v !== 'string' || v.trim() === '') throw new OverlayError(`${field} must be a non-empty string`);
  if (v.length > max) throw new OverlayError(`${field} is longer than ${max} characters`);
  if (CONTROL_RE.test(v)) throw new OverlayError(`${field} contains a control or invisible format character`);
}

/** An ISO 8601 timestamp, as the CLI writes them. */
function timestamp(v: unknown, field: string): asserts v is string {
  if (typeof v !== 'string' || v.length > 40 || Number.isNaN(Date.parse(v))) throw new OverlayError(`${field} must be an ISO timestamp`);
}

/** A finite weight within +-MAX_OVERLAY_WEIGHT (null allowed when `nullable`). */
function weightValue(v: unknown, field: string, nullable = false): void {
  if (nullable && v === null) return;
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new OverlayError(`${field} must be a finite number`);
  if (Math.abs(v) > MAX_OVERLAY_WEIGHT) throw new OverlayError(`${field} must be between -${MAX_OVERLAY_WEIGHT} and ${MAX_OVERLAY_WEIGHT} (got ${v})`);
}

/**
 * Throws OverlayError unless `m` is a priority match the overlay may hold: `{ route }` with a plain
 * pattern of 1..MAX_OVERLAY_PATTERN characters, no control character, at most MAX_OVERLAY_STARS '*'
 * and never a `{ re }` object (SEC MOD-9); or `{ feature }` with a feature id of 1..MAX_OVERLAY_FEATURE
 * characters and no control character.
 */
export function validatePriorityMatch(m: unknown, field = 'match'): asserts m is PriorityMatch {
  if (!isPlainObject(m) || Object.keys(m).length !== 1 || !('route' in m || 'feature' in m)) {
    throw new OverlayError(`${field} must be { route } or { feature }`);
  }
  if ('feature' in m) {
    boundedText(m.feature, MAX_OVERLAY_FEATURE, `${field}.feature`);
    return;
  }
  const p = m.route;
  if (typeof p !== 'string') throw new OverlayError(`${field}.route must be a plain pattern string ({ re } patterns are allowed only in tracked config files)`);
  boundedText(p, MAX_OVERLAY_PATTERN, `${field}.route`);
  const stars = [...p].filter((c) => c === '*').length;
  if (stars > MAX_OVERLAY_STARS) throw new OverlayError(`${field}.route has ${stars} '*' (at most ${MAX_OVERLAY_STARS})`);
  try {
    validateTextPattern(p, { allowRegex: false }, `${field}.route`);
  } catch (e) {
    throw new OverlayError((e as Error).message);
  }
}

/** Parses a `--weight` value: a finite decimal number within +-MAX_OVERLAY_WEIGHT. Throws OverlayError. */
export function parseWeight(text: string): number {
  const n = Number(text);
  if (!WEIGHT_RE.test(text.trim()) || !Number.isFinite(n)) throw new OverlayError(`the weight must be a finite number (got ${JSON.stringify(text.slice(0, 40))})`);
  weightValue(n, 'the weight');
  return n;
}

/** The stable id of a priority match: 'p-' + the first 8 hex of sha256(canonicalJson(match)). */
export function priorityId(match: PriorityMatch): string {
  return `p-${createHash('sha256').update(canonicalJson(match)).digest('hex').slice(0, 8)}`;
}

/** Throws OverlayError unless `target` is a slug (SLUG_RE, the one rule for names that become path segments). */
export function assertTarget(target: unknown): asserts target is string {
  if (!isSlug(target)) throw new OverlayError(`the target must match ${SLUG_RE.source} (got ${JSON.stringify(typeof target === 'string' ? target.slice(0, 80) : target)})`);
}

function validateFlow(f: unknown, field: string): void {
  if (!isPlainObject(f)) throw new OverlayError(`${field} must be an object`);
  onlyKeys(f, FLOW_KEYS, field);
  if (typeof f.id !== 'string' || f.id.length > FLOW_ID_MAX || !FLOW_ID_RE.test(f.id)) {
    throw new OverlayError(`${field}.id must match ${FLOW_ID_RE.source} and be at most ${FLOW_ID_MAX} characters`);
  }
  boundedText(f.name, MAX_TEXT, `${field}.name`);
  // The tracked-config matcher rules, minus `{ re }` (SEC MOD-9).
  const opts = { allowRegex: false };
  try {
    if (f.from !== undefined) validateStateMatcher(f.from, opts, `${field}.from`);
    if (f.to === undefined) throw new OverlayError(`${field}.to is required`);
    validateStateMatcher(f.to, opts, `${field}.to`);
    if (f.via !== undefined) {
      if (!Array.isArray(f.via) || f.via.length > MAX_VIA) throw new OverlayError(`${field}.via must be an array of at most ${MAX_VIA} matchers`);
      f.via.forEach((m, i) => validateStateMatcher(m, opts, `${field}.via[${i}]`));
    }
  } catch (e) {
    throw e instanceof OverlayError ? e : new OverlayError((e as Error).message);
  }
  if (f.fromSuggestion !== null && (typeof f.fromSuggestion !== 'string' || !SUGGESTION_ID_RE.test(f.fromSuggestion))) {
    throw new OverlayError(`${field}.fromSuggestion must be a suggestion id or null`);
  }
  weightValue(f.priority, `${field}.priority`, true);
  timestamp(f.acceptedAt, `${field}.acceptedAt`);
}

/**
 * Throws OverlayError naming the field unless `raw` is a valid Overlay of `target` (when given):
 * exactly the C6 keys, overlayVersion 1 (UnsupportedOverlayError otherwise), the target a slug,
 * priorities with ids that match their match, unique, valid matches and weights; accepted flows that
 * are FlowDecls with `{ re }`-free matchers; suggestion statuses keyed by suggestion id. Returns it typed.
 */
export function validateOverlay(raw: unknown, target?: string): Overlay {
  if (!isPlainObject(raw)) throw new OverlayError('overlay must be a JSON object');
  if (raw.overlayVersion !== OVERLAY_VERSION) {
    throw new UnsupportedOverlayError(`Unsupported overlayVersion ${JSON.stringify(raw.overlayVersion)} (expected ${OVERLAY_VERSION})`);
  }
  onlyKeys(raw, OVERLAY_KEYS, 'overlay');
  assertTarget(raw.target);
  if (target !== undefined && raw.target !== target) throw new OverlayError(`overlay.target is "${raw.target}", not "${target}"`);
  timestamp(raw.updatedAt, 'overlay.updatedAt');
  if (!Array.isArray(raw.priorities) || raw.priorities.length > MAX_OVERLAY_ENTRIES) {
    throw new OverlayError(`overlay.priorities must be an array of at most ${MAX_OVERLAY_ENTRIES} entries`);
  }
  const ids = new Set<string>();
  raw.priorities.forEach((p: unknown, i: number) => {
    const field = `overlay.priorities[${i}]`;
    if (!isPlainObject(p)) throw new OverlayError(`${field} must be an object`);
    onlyKeys(p, PRIORITY_KEYS, field);
    validatePriorityMatch(p.match, `${field}.match`);
    if (typeof p.id !== 'string' || !PRIORITY_ID_RE.test(p.id) || p.id !== priorityId(p.match)) {
      throw new OverlayError(`${field}.id must be ${priorityId(p.match)} (derived from its match)`);
    }
    if (ids.has(p.id)) throw new OverlayError(`${field}.id ${p.id} is listed twice`);
    ids.add(p.id);
    weightValue(p.weight, `${field}.weight`);
    if (p.source !== 'cli' && p.source !== 'ui') throw new OverlayError(`${field}.source must be "cli" or "ui"`);
    timestamp(p.at, `${field}.at`);
  });
  if (!Array.isArray(raw.acceptedFlows) || raw.acceptedFlows.length > MAX_OVERLAY_ENTRIES) {
    throw new OverlayError(`overlay.acceptedFlows must be an array of at most ${MAX_OVERLAY_ENTRIES} flows`);
  }
  const flowIds = new Set<string>();
  raw.acceptedFlows.forEach((f: unknown, i: number) => {
    validateFlow(f, `overlay.acceptedFlows[${i}]`);
    const id = (f as { id: string }).id;
    if (flowIds.has(id)) throw new OverlayError(`overlay.acceptedFlows[${i}].id ${id} is listed twice`);
    flowIds.add(id);
  });
  if (!isPlainObject(raw.suggestionStatus) || Object.keys(raw.suggestionStatus).length > MAX_OVERLAY_ENTRIES) {
    throw new OverlayError(`overlay.suggestionStatus must be an object of at most ${MAX_OVERLAY_ENTRIES} entries`);
  }
  for (const [k, s] of Object.entries(raw.suggestionStatus)) {
    const field = `overlay.suggestionStatus[${JSON.stringify(k.slice(0, 40))}]`;
    if (!SUGGESTION_ID_RE.test(k)) throw new OverlayError(`${field}: the key must be a suggestion id`);
    if (!isPlainObject(s)) throw new OverlayError(`${field} must be an object`);
    onlyKeys(s, STATUS_KEYS, field);
    if (s.status !== 'accepted' && s.status !== 'rejected') throw new OverlayError(`${field}.status must be "accepted" or "rejected"`);
    weightValue(s.priority, `${field}.priority`, true);
    timestamp(s.at, `${field}.at`);
  }
  return raw as unknown as Overlay;
}

/** Parses and validates overlay.json text of `target`. Throws OverlayError (UnsupportedOverlayError for another version). */
export function parseOverlay(text: string, target: string): Overlay {
  if (Buffer.byteLength(text) > MAX_OVERLAY_BYTES) throw new OverlayError(`overlay.json is larger than ${MAX_OVERLAY_BYTES} bytes`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new OverlayError(`overlay.json is not valid JSON: ${(e as Error).message}`);
  }
  return validateOverlay(raw, target);
}

/** sha256 (hex) of canonicalJson(overlay); null for no overlay. */
export function overlayHash(o: Overlay | null): string | null {
  return o === null ? null : createHash('sha256').update(canonicalJson(o)).digest('hex');
}

/** The overlay's priority entries as frontier rules, in file order (they follow the config's rules). */
export function overlayRules(o: Overlay | null): PriorityRule[] {
  return (o?.priorities ?? []).map((p) => ({ match: p.match, weight: p.weight }));
}

/** The overlay's accepted flows as plain FlowDecls (C4 keys only), in file order. */
export function overlayFlows(o: Overlay | null): FlowDecl[] {
  return (o?.acceptedFlows ?? []).map((f) => ({
    id: f.id, name: f.name, ...(f.from !== undefined ? { from: f.from } : {}), to: f.to, ...(f.via !== undefined ? { via: f.via } : {}),
  }));
}

// ---------- files ----------

/** ARIADNE_HOME/targets/<target>/overlay.json (confined to ARIADNE_HOME). Throws OverlayError for a target that is not a slug. */
export function overlayPath(target: string): string {
  assertTarget(target);
  return homePath('targets', target, 'overlay.json');
}

/**
 * The overlay of `target` under `home`, or null when there is none. The target must be a slug
 * (OverlayError otherwise); the file is opened through openIn() (src/read/validate.ts), so a target
 * directory or overlay.json that is a symlink, or anything resolving outside `home`, is refused with
 * PathEscapeError, and a file larger than MAX_OVERLAY_BYTES is refused before it is read.
 */
export function readOverlayIn(home: string, target: string): Overlay | null {
  assertTarget(target);
  // openIn checks that the path still names the file it opened. A writer's atomic rename landing
  // between the open and that check fails it although nothing escaped, so a refusal is retried: each
  // attempt is checked again, so a retry can never read a file outside `home`.
  // After the last attempt, a path that is still a plain file inside `home` (no symlink) lost the race
  // to writers (OverlayBusyError); anything else is the refusal it is.
  let fd: number | null = null;
  for (let attempt = 1; ; attempt++) {
    try {
      fd = openIn(home, 'targets', target, 'overlay.json');
      break;
    } catch (e) {
      if (!(e instanceof PathEscapeError)) throw e;
      if (attempt >= 3) throw plainFileIn(home, target) ? new OverlayBusyError(`overlay.json of ${target} kept changing while it was read`) : e;
    }
  }
  // openIn returns null for any open error. Only a missing file is "no overlay": a file that exists
  // but cannot be opened (EACCES, EMFILE, a directory, ...) throws, so a writer never starts from an
  // empty overlay and erases accepted flows or suggestion statuses.
  if (fd === null) {
    const path = resolveIn(home, 'targets', target, 'overlay.json');
    try {
      lstatSync(/*turbopackIgnore: true*/ path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error(`cannot read overlay.json of ${target}: ${(e as Error).message}`);
    }
    throw new Error(`cannot read overlay.json of ${target}: it exists but cannot be opened as a regular file`);
  }
  let text: string;
  try {
    if (fstatSync(fd).size > MAX_OVERLAY_BYTES) throw new OverlayError(`overlay.json of ${target} is larger than ${MAX_OVERLAY_BYTES} bytes`);
    // A descriptor, not a path: the comment keeps the UI's Next build from tracing the whole project (D8).
    text = readFileSync(/*turbopackIgnore: true*/ fd, 'utf8');
  } finally {
    closeSync(fd);
  }
  return parseOverlay(text, target);
}

/** Whether overlay.json of `target` is now a regular file inside `home`, reached through no symlink. */
function plainFileIn(home: string, target: string): boolean {
  try {
    const path = resolveIn(home, 'targets', target, 'overlay.json');
    return realpathSync(/*turbopackIgnore: true*/ path) === join(realpathSync(/*turbopackIgnore: true*/ home), 'targets', target, 'overlay.json')
      && lstatSync(/*turbopackIgnore: true*/ path).isFile();
  } catch {
    return false;
  }
}

/** readOverlayIn(ARIADNE_HOME, target). */
export function readOverlay(target: string): Overlay | null {
  return readOverlayIn(ariadneHome(), target);
}

export interface PriorityInput {
  match: PriorityMatch;
  weight: number;
  source: 'cli' | 'ui';
}

/** Throws OverlayError unless `p` is a valid priority input (match, weight, source). */
export function validatePriorityInput(p: PriorityInput): void {
  validatePriorityMatch(p.match);
  weightValue(p.weight, 'the weight');
  if (p.source !== 'cli' && p.source !== 'ui') throw new OverlayError('the source must be "cli" or "ui"');
}

