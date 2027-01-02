// Contract Q2: sibling <run folder>/quality-facts.json writer and reader (story quality-facts-collector).
// Single writer owned by the crawler (like suggestions.json): written atomically at every checkpoint
// and at finish, and reloaded on --resume so states collected in earlier sessions keep their facts.
//
// Version rule: a reader refuses an unknown `schema` or `kind`; any field added in a future minor
// revision is optional with a default. No page body text, input value, cookie, storage or query text
// is ever written here: control keys (Control.key) are written with e-mail addresses and URL query
// strings redacted (sanitizeQualityControlKey).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import Color from 'colorjs.io';
import type { AuditViolation, Box, ContrastSample, StateAudits } from '../model.ts';
import { writeFileAtomic } from '../store.ts';

export const QUALITY_FACTS_FILE = 'quality-facts.json';
export const QUALITY_FACTS_SCHEMA = 1;
export const QUALITY_FACTS_KIND = 'ariadne-quality-facts';

export type ControlDisplay = 'inline' | 'block' | 'other';
export type ControlPosition = 'static' | 'fixed' | 'sticky' | 'other';
export type ClippedAxis = 'x' | 'y' | 'both';
export type ClippedTruncation = 'ellipsis' | 'line-clamp' | 'none';

export interface QualityControlFacts {
  /** Page-coordinate visible box clipped by every clipping ancestor (and viewport for fixed), or null. */
  visible: Box | null;
  /** Hit test at visible box centre via elementFromPoint; null when visible is null or outside viewport. */
  onTop: boolean | null;
  display: ControlDisplay;
  inTextBlock: boolean;
  label: { box: Box } | null;
  position: ControlPosition;
  fontSizePx: number;
  tabindex: number | null;
}

export interface ClippedTextFact {
  box: Box;
  axis: ClippedAxis;
  truncation: ClippedTruncation;
  hasTitle: boolean;
  inScroller: boolean;
}

/** One generated-page tell: how many elements matched and the first TELL_BOX_CAP of their page boxes. */
export interface TellFact {
  count: number;
  boxes: Box[];
}

/**
 * Style facts for the generated-page tells (story PANT-4994). Computed style and same-origin
 * stylesheet text only; no page text is kept. `easeVars.undefinedNames` holds custom property
 * names (`--ease-*`) that a readable sheet uses in var() with no fallback and that nothing defines;
 * `sheetsUnread` counts sheets whose rules could not be read (cross-origin), which can hide a definition.
 */
export interface StateTellFacts {
  eyebrow: TellFact;
  gradientText: TellFact;
  sideTab: TellFact;
  transitionAll: TellFact;
  easeIn: TellFact;
  monoLabel: TellFact;
  nestedCard: TellFact;
  easeVars: { undefinedNames: string[]; sheetsUnread: number };
}

export const TELL_KEYS = ['eyebrow', 'gradientText', 'sideTab', 'transitionAll', 'easeIn', 'monoLabel', 'nestedCard'] as const;
export type TellKey = (typeof TELL_KEYS)[number];
const EASE_VAR_NAME = /^--ease[A-Za-z0-9_-]{0,40}$/;

export interface StateQualityFacts {
  scroll: { x: number; y: number };
  doc: { scrollWidth: number; clientWidth: number; scrollHeight: number };
  controls: Record<string, QualityControlFacts>;
  clipped: ClippedTextFact[];
  firstH1: Box | null;
  /** In-page milliseconds: `facts` for the quality pass; `axe` null when axe is off or was skipped. */
  ms: { facts: number; axe: number | null };
  /** Generated-page tells; absent in files written before PANT-4994 (optional, Q2 version rule). */
  tells?: StateTellFacts;
}

export interface QualityFactsFile {
  schema: typeof QUALITY_FACTS_SCHEMA;
  kind: typeof QUALITY_FACTS_KIND;
  run: string;
  crawler: string;
  states: Record<string, StateQualityFacts>;
}

/** Thrown when quality-facts.json cannot be parsed or fails the Q2 version/shape rule. */
export class QualityFactsError extends Error {}

const DISPLAYS = new Set<string>(['inline', 'block', 'other']);
const POSITIONS = new Set<string>(['static', 'fixed', 'sticky', 'other']);
const AXES = new Set<string>(['x', 'y', 'both']);
const TRUNCATIONS = new Set<string>(['ellipsis', 'line-clamp', 'none']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function validateBox(v: unknown, field: string): Box {
  if (!isPlainObject(v)) throw new QualityFactsError(`${field} must be a Box object`);
  const { x, y, width, height } = v;
  if (!isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(width) || !isFiniteNum(height)) {
    throw new QualityFactsError(`${field} must have finite numeric x, y, width, height`);
  }
  return { x, y, width, height };
}

function validateControlFacts(v: unknown, field: string): QualityControlFacts {
  if (!isPlainObject(v)) throw new QualityFactsError(`${field} must be an object`);
  const visible = v.visible === null ? null : validateBox(v.visible, `${field}.visible`);
  if (v.onTop !== null && typeof v.onTop !== 'boolean') {
    throw new QualityFactsError(`${field}.onTop must be a boolean or null`);
  }
  if (typeof v.display !== 'string' || !DISPLAYS.has(v.display)) {
    throw new QualityFactsError(`${field}.display must be inline, block, or other`);
  }
  if (typeof v.inTextBlock !== 'boolean') {
    throw new QualityFactsError(`${field}.inTextBlock must be a boolean`);
  }
  let label: { box: Box } | null = null;
  if (v.label !== null) {
    if (!isPlainObject(v.label)) throw new QualityFactsError(`${field}.label must be { box } or null`);
    label = { box: validateBox(v.label.box, `${field}.label.box`) };
  }
  if (typeof v.position !== 'string' || !POSITIONS.has(v.position)) {
    throw new QualityFactsError(`${field}.position must be static, fixed, sticky, or other`);
  }
  if (!isFiniteNum(v.fontSizePx)) {
    throw new QualityFactsError(`${field}.fontSizePx must be a finite number`);
  }
  if (v.tabindex !== null && !isFiniteNum(v.tabindex)) {
    throw new QualityFactsError(`${field}.tabindex must be a finite number or null`);
  }
  return {
    visible,
    onTop: v.onTop,
    display: v.display as ControlDisplay,
    inTextBlock: v.inTextBlock,
    label,
    position: v.position as ControlPosition,
    fontSizePx: v.fontSizePx,
    tabindex: v.tabindex,
  };
}

function validateClipped(v: unknown, field: string): ClippedTextFact {
  if (!isPlainObject(v)) throw new QualityFactsError(`${field} must be an object`);
  const box = validateBox(v.box, `${field}.box`);
  if (typeof v.axis !== 'string' || !AXES.has(v.axis)) {
    throw new QualityFactsError(`${field}.axis must be x, y, or both`);
  }
  if (typeof v.truncation !== 'string' || !TRUNCATIONS.has(v.truncation)) {
    throw new QualityFactsError(`${field}.truncation must be ellipsis, line-clamp, or none`);
  }
  if (typeof v.hasTitle !== 'boolean') {
    throw new QualityFactsError(`${field}.hasTitle must be a boolean`);
  }
  if (typeof v.inScroller !== 'boolean') {
    throw new QualityFactsError(`${field}.inScroller must be a boolean`);
  }
  return {
    box,
    axis: v.axis as ClippedAxis,
    truncation: v.truncation as ClippedTruncation,
    hasTitle: v.hasTitle,
    inScroller: v.inScroller,
  };
}

function validateTells(v: unknown, field: string): StateTellFacts {
  if (!isPlainObject(v)) throw new QualityFactsError(`${field} must be an object`);
  const out = {} as Record<TellKey, TellFact>;
  for (const key of TELL_KEYS) {
    const t = v[key];
    if (!isPlainObject(t) || !isFiniteNum(t.count) || t.count < 0 || !Array.isArray(t.boxes)) {
      throw new QualityFactsError(`${field}.${key} must be { count, boxes }`);
    }
    out[key] = { count: t.count, boxes: t.boxes.map((b, i) => validateBox(b, `${field}.${key}.boxes[${i}]`)) };
  }
  const ev = v.easeVars;
  if (!isPlainObject(ev) || !Array.isArray(ev.undefinedNames) || !isFiniteNum(ev.sheetsUnread)) {
    throw new QualityFactsError(`${field}.easeVars must be { undefinedNames, sheetsUnread }`);
  }
  for (const n of ev.undefinedNames) {
    if (typeof n !== 'string' || !EASE_VAR_NAME.test(n)) {
      throw new QualityFactsError(`${field}.easeVars.undefinedNames must hold --ease-* names`);
    }
  }
  return { ...out, easeVars: { undefinedNames: [...(ev.undefinedNames as string[])], sheetsUnread: ev.sheetsUnread } };
}

function validateStateFacts(v: unknown, field: string): StateQualityFacts {
  if (!isPlainObject(v)) throw new QualityFactsError(`${field} must be an object`);
  if (!isPlainObject(v.scroll) || !isFiniteNum(v.scroll.x) || !isFiniteNum(v.scroll.y)) {
    throw new QualityFactsError(`${field}.scroll must be { x, y }`);
  }
  if (
    !isPlainObject(v.doc) ||
    !isFiniteNum(v.doc.scrollWidth) ||
    !isFiniteNum(v.doc.clientWidth) ||
    !isFiniteNum(v.doc.scrollHeight)
  ) {
    throw new QualityFactsError(`${field}.doc must be { scrollWidth, clientWidth, scrollHeight }`);
  }
  if (!isPlainObject(v.controls)) throw new QualityFactsError(`${field}.controls must be an object`);
  const controls: Record<string, QualityControlFacts> = {};
  for (const [k, cv] of Object.entries(v.controls)) {
    controls[k] = validateControlFacts(cv, `${field}.controls[${JSON.stringify(k)}]`);
  }
  if (!Array.isArray(v.clipped)) throw new QualityFactsError(`${field}.clipped must be an array`);
  const clipped = v.clipped.map((c, i) => validateClipped(c, `${field}.clipped[${i}]`));
  const firstH1 = v.firstH1 === null ? null : validateBox(v.firstH1, `${field}.firstH1`);
  if (!isPlainObject(v.ms) || !isFiniteNum(v.ms.facts) || (v.ms.axe !== null && !isFiniteNum(v.ms.axe))) {
    throw new QualityFactsError(`${field}.ms must be { facts: number, axe: number | null }`);
  }
  return {
    scroll: { x: v.scroll.x, y: v.scroll.y },
    doc: {
      scrollWidth: v.doc.scrollWidth,
      clientWidth: v.doc.clientWidth,
      scrollHeight: v.doc.scrollHeight,
    },
    controls,
    clipped,
    firstH1,
    ms: { facts: v.ms.facts, axe: v.ms.axe as number | null },
    ...(v.tells === undefined ? {} : { tells: validateTells(v.tells, `${field}.tells`) }),
  };
}

/**
 * Parses and validates quality-facts.json (Contract Q2).
 * Refuses unknown `schema` or `kind` and validates every required field; extra fields added by
 * future versions are tolerated (version rule).
 */
export function parseQualityFactsFile(text: string, expectedRun?: string): QualityFactsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new QualityFactsError(`${QUALITY_FACTS_FILE} is not valid JSON: ${(e as Error).message}`);
  }
  if (!isPlainObject(raw)) throw new QualityFactsError(`${QUALITY_FACTS_FILE} must be a JSON object`);
  if (raw.schema !== QUALITY_FACTS_SCHEMA) {
    throw new QualityFactsError(`Unsupported quality-facts schema ${JSON.stringify(raw.schema)} (expected ${QUALITY_FACTS_SCHEMA})`);
  }
  if (raw.kind !== QUALITY_FACTS_KIND) {
    throw new QualityFactsError(`Unsupported quality-facts kind ${JSON.stringify(raw.kind)} (expected ${QUALITY_FACTS_KIND})`);
  }
  if (typeof raw.run !== 'string' || raw.run.length === 0) {
    throw new QualityFactsError(`${QUALITY_FACTS_FILE}.run must be a non-empty string`);
  }
  if (expectedRun !== undefined && raw.run !== expectedRun) {
    throw new QualityFactsError(`${QUALITY_FACTS_FILE} is for run ${raw.run}, not ${expectedRun}`);
  }
  if (typeof raw.crawler !== 'string' || raw.crawler.length === 0) {
    throw new QualityFactsError(`${QUALITY_FACTS_FILE}.crawler must be a non-empty string`);
  }
  if (!isPlainObject(raw.states)) {
    throw new QualityFactsError(`${QUALITY_FACTS_FILE}.states must be an object`);
  }
  const states: Record<string, StateQualityFacts> = {};
  for (const [sid, sv] of Object.entries(raw.states)) {
    states[sid] = validateStateFacts(sv, `states[${JSON.stringify(sid)}]`);
  }
  return {
    schema: QUALITY_FACTS_SCHEMA,
    kind: QUALITY_FACTS_KIND,
    run: raw.run,
    crawler: raw.crawler,
    states,
  };
}

/** Builds a Contract Q2 QualityFactsFile payload. */
export function qualityFactsFile(
  run: string,
  crawler: string,
  states: Record<string, StateQualityFacts>,
): QualityFactsFile {
  return {
    schema: QUALITY_FACTS_SCHEMA,
    kind: QUALITY_FACTS_KIND,
    run,
    crawler,
    states,
  };
}

/**
 * Single-writer store for <runDir>/quality-facts.json owned by the crawler.
 * Preserves existing state facts across --resume and writes atomically at checkpoints and finish.
 */
export class QualityFactsStore {
  private states: Record<string, StateQualityFacts>;

  constructor(initial: Record<string, StateQualityFacts> = {}) {
    this.states = { ...initial };
  }

  get size(): number {
    return Object.keys(this.states).length;
  }

  has(stateId: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.states, stateId);
  }

  get(stateId: string): StateQualityFacts | undefined {
    return this.states[stateId];
  }

  set(stateId: string, facts: StateQualityFacts): void {
    this.states[stateId] = facts;
  }

  toFile(run: string, crawler: string): QualityFactsFile {
    return qualityFactsFile(run, crawler, { ...this.states });
  }

  /** Writes quality-facts.json atomically (0600, temp + rename) and returns bytes written. */
  writeAtomic(runDir: string, run: string, crawler: string): number {
    const body = JSON.stringify(this.toFile(run, crawler));
    const buf = Buffer.from(body, 'utf8');
    writeFileAtomic(join(runDir, QUALITY_FACTS_FILE), buf);
    return buf.length;
  }

  /** Reads an existing quality-facts.json on --resume; returns null if the file does not exist yet. */
  static loadIfExists(runDir: string, expectedRun: string): QualityFactsStore | null {
    const file = join(runDir, QUALITY_FACTS_FILE);
    if (!existsSync(file)) return null;
    const parsed = parseQualityFactsFile(readFileSync(file, 'utf8'), expectedRun);
    return new QualityFactsStore(parsed.states);
  }
}

// ---------- Control-key redaction (privacy) ----------

/**
 * An e-mail address inside a Control.key (the key's parts are separated by `|`). A superset of
 * `[^\s|@<>]+@[^\s|@<>]+\.[^\s|@<>]+` that matches the same span for every whole address, and also an
 * address cut before its dot (collect.js caps an accessible name at 160 characters).
 */
const EMAIL_IN_KEY = /[^\s|@<>]+(?:@|%40)[^\s|@<>]+/gi;
/** A URL query string inside a Control.key (a link whose accessible name is a URL). */
const QUERY_IN_KEY = /\?[^|\s]+/g;
/** A URL fragment attached to a path/URL inside a Control.key (e.g. /cb#access_token=...); ignores standalone "#42" labels. */
const FRAGMENT_IN_KEY = /(?<=[^\s|])#[^|\s]+/g;

function redactKeyPart(match: string): string {
  return `<redacted:${createHash('sha256').update(match).digest('hex').slice(0, 8)}>`;
}

/**
 * The form of a Control.key written to quality-facts.json and ContrastSample.controlKey: every
 * e-mail address and every URL query string in it replaced by `<redacted:` + the first 8 hex digits
 * of its SHA-256 + `>`. Deterministic, so a reader finds a control's facts with
 * `facts.controls[sanitizeQualityControlKey(c.key)] ?? facts.controls[c.key]`; a key with neither
 * (`button|Save|0`) is returned unchanged.
 */
export function sanitizeQualityControlKey(key: string): string {
  return key.replace(EMAIL_IN_KEY, redactKeyPart).replace(QUERY_IN_KEY, redactKeyPart).replace(FRAGMENT_IN_KEY, redactKeyPart);
}

/** The same facts with every control key passed through sanitizeQualityControlKey. */
export function sanitizeStateFacts(facts: StateQualityFacts): StateQualityFacts {
  const controls: Record<string, QualityControlFacts> = {};
  for (const [k, v] of Object.entries(facts.controls)) controls[sanitizeQualityControlKey(k)] = v;
  return { ...facts, controls };
}

// ---------- In-page quality module & axe-core runner ----------

/** Plain-JS in-page quality facts & geometry probe source (src/browser/quality.js). */
export const QUALITY_SRC = readFileSync(new URL('../browser/quality.js', import.meta.url), 'utf8').trim();

/** WCAG 2.2 AA rule tags run by the in-crawl axe pass (includes color-contrast and target-size). */
export const AXE_WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

/**
 * The options passed to axe.run. `preload: false`: axe never fetches the page's stylesheets itself
 * (its CSSOM preload would XHR every <link rel="stylesheet">, cross-origin ones included).
 * `iframes: false`: axe never posts to or waits on frames (each frame costs a ping and a wait).
 * Together they keep the axe step at zero network requests.
 */
export const AXE_RUN_OPTIONS = {
  runOnly: { type: 'tag', values: [...AXE_WCAG_TAGS] },
  resultTypes: ['violations', 'incomplete'],
  preload: false,
  iframes: false,
} as const;

/** The isolated world axe runs in: never the page's main world. */
export const AXE_WORLD_NAME = 'ariadne-axe';

/** Cap per-rule boxes and contrast samples per state so pathological pages stay bounded. */
const MAX_BOXES_PER_RULE = 200;
const MAX_CONTRAST_SAMPLES = 200;
const MAX_VIOLATIONS = 200;

const requireFromHere = createRequire(import.meta.url);
let cachedAxeSrc: string | null = null;

/** Reads axe-core's minified browser bundle from Node (never fetched by the target page). */
export function getAxeSource(): string {
  if (cachedAxeSrc === null) {
    try {
      cachedAxeSrc = readFileSync(requireFromHere.resolve('axe-core/axe.min.js'), 'utf8');
    } catch {
      const axePkg = requireFromHere('axe-core') as { source: string };
      cachedAxeSrc = axePkg.source;
    }
  }
  return cachedAxeSrc;
}

/** The bundled axe-core version (package.json of the axe-core dependency): the only version ever recorded. */
export const AXE_VERSION: string = (requireFromHere('axe-core/package.json') as { version: string }).version;

/** Safe, fixed error strings for `audits.engines.axe.error`: never page or engine message text. */
export type AxeErrorCode = 'timed out' | 'page closed' | 'axe failed' | 'invalid axe output';

/** Thrown by runInPageAxe with one of the fixed AxeErrorCode messages. */
export class AxeRunError extends Error {
  constructor(readonly code: AxeErrorCode) {
    super(code);
  }
}

/** Maps any error from the axe step to a fixed AxeErrorCode (never the error's own text). */
export function safeAxeError(e: unknown): AxeErrorCode {
  if (e instanceof AxeRunError) return e.code;
  const why = (e as { why?: unknown })?.why;
  if (why === 'stuck') return 'timed out';
  if (why === 'crashed' || why === 'closed') return 'page closed';
  if ((e as { name?: unknown })?.name === 'TimeoutError') return 'timed out';
  return 'axe failed';
}

const IMPACTS = new Set<string>(['minor', 'moderate', 'serious', 'critical']);
const RULE_ID = /^[a-z0-9-]{1,64}$/;
/** A colour as axe (`#rrggbb`) or getComputedStyle (`rgb(...)`, `hsl(...)`, `oklch(...)`, `color(srgb ...)`) writes it. */
const COLOR = /^(#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(\s*[a-z0-9.,% /+-]{1,64}\))$/i;

function computeApcaLc(fg: string, bg: string): number | null {
  if (!fg || !bg) return null;
  try {
    const lc = new Color(bg).contrast(new Color(fg), 'APCA');
    return Number.isFinite(lc) ? Math.round(lc * 10) / 10 : null;
  } catch {
    return null;
  }
}

function computeWcag2Ratio(fg: string, bg: string): number | null {
  if (!fg || !bg) return null;
  try {
    const r = new Color(bg).contrast(new Color(fg), 'WCAG21');
    return Number.isFinite(r) ? Math.round(r * 100) / 100 : null;
  } catch {
    return null;
  }
}

function msToSec(ms: number): number {
  return Math.round(ms * 1000) / 1e6;
}

export interface RawAxeContrastSample {
  fg: string;
  bg: string;
  fontSizePx: number;
  fontWeight: number;
  box: Box;
  controlKey: string | null;
  failing: boolean;
  wcag2Ratio: number | null;
}

interface RawAxeEvalResult {
  version: string;
  violations: AuditViolation[];
  wcag2Failures: number;
  samples: RawAxeContrastSample[];
}

export interface InPageAxeResult {
  audits: StateAudits;
  contrastSamples: ContrastSample[];
  axeMs: number;
}

function safeBox(v: unknown): Box | null {
  if (!isPlainObject(v)) return null;
  const { x, y, width, height } = v;
  if (!isFiniteNum(x) || !isFiniteNum(y) || !isFiniteNum(width) || !isFiniteNum(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function safeCount(v: unknown): number {
  return isFiniteNum(v) && v >= 0 ? Math.floor(v) : 0;
}

/**
 * Strict validation of what the isolated-world runner returned. Anything not of the expected shape
 * is dropped or refused (AxeRunError 'invalid axe output'); rule ids must match /^[a-z0-9-]{1,64}$/,
 * an impact outside minor/moderate/serious/critical becomes null, colours must look like colours,
 * and the version must be the bundled axe-core's.
 */
export function validateRawAxe(raw: unknown): RawAxeEvalResult {
  if (!isPlainObject(raw) || !Array.isArray(raw.violations) || !Array.isArray(raw.samples)) {
    throw new AxeRunError('invalid axe output');
  }
  if (raw.version !== AXE_VERSION) throw new AxeRunError('invalid axe output');
  const violations: AuditViolation[] = [];
  for (const v of raw.violations.slice(0, MAX_VIOLATIONS)) {
    if (!isPlainObject(v) || typeof v.rule !== 'string' || !RULE_ID.test(v.rule)) continue;
    const boxes: Box[] = [];
    if (Array.isArray(v.boxes)) {
      for (const b of v.boxes.slice(0, MAX_BOXES_PER_RULE)) {
        const sb = safeBox(b);
        if (sb !== null) boxes.push(sb);
      }
    }
    violations.push({
      rule: v.rule,
      impact: typeof v.impact === 'string' && IMPACTS.has(v.impact) ? (v.impact as AuditViolation['impact']) : null,
      count: safeCount(v.count),
      boxes,
    });
  }
  const samples: RawAxeContrastSample[] = [];
  for (const s of raw.samples.slice(0, MAX_CONTRAST_SAMPLES)) {
    if (!isPlainObject(s)) continue;
    const box = safeBox(s.box);
    if (box === null) continue;
    samples.push({
      fg: typeof s.fg === 'string' && COLOR.test(s.fg) ? s.fg : '',
      bg: typeof s.bg === 'string' && COLOR.test(s.bg) ? s.bg : '',
      fontSizePx: isFiniteNum(s.fontSizePx) && s.fontSizePx >= 0 ? s.fontSizePx : 0,
      fontWeight: isFiniteNum(s.fontWeight) && s.fontWeight > 0 ? s.fontWeight : 400,
      box,
      controlKey: typeof s.controlKey === 'string' && s.controlKey.length > 0 ? sanitizeQualityControlKey(s.controlKey) : null,
      failing: s.failing === true,
      wcag2Ratio: isFiniteNum(s.wcag2Ratio) && s.wcag2Ratio > 0 ? s.wcag2Ratio : null,
    });
  }
  return { version: AXE_VERSION, violations, wcag2Failures: safeCount(raw.wcag2Failures), samples };
}

/**
 * The ContrastSample[] and `audits.contrast` of validated samples (in order, so `failing[].sample`
 * indexes `contrastSamples`). `wcag2Failures` is axe's color-contrast violation node count. APCA Lc
 * is computed in Node for each failing sample; a sample whose fg or bg does not parse (or is empty)
 * has no Lc: it is never counted in `apcaFailures` and is not listed in `failing`. `failing` lists the
 * failing samples whose Lc and WCAG 2 ratio (axe's, else computed from fg/bg) are both known.
 */
export function summarizeContrast(
  samples: RawAxeContrastSample[],
  wcag2Failures: number,
): { contrastSamples: ContrastSample[]; contrast: NonNullable<StateAudits['contrast']> } {
  const contrastSamples: ContrastSample[] = [];
  const failing: { sample: number; wcag2Ratio: number; apcaLc: number }[] = [];
  let apcaFailures = 0;
  for (const s of samples) {
    const idx = contrastSamples.length;
    contrastSamples.push({ fg: s.fg, bg: s.bg, fontSizePx: s.fontSizePx, fontWeight: s.fontWeight, box: s.box, controlKey: s.controlKey });
    if (!s.failing) continue;
    const lc = computeApcaLc(s.fg, s.bg);
    if (lc === null) continue;
    const isLarge = s.fontSizePx >= 24 || (s.fontSizePx >= 18.66 && s.fontWeight >= 700);
    if (Math.abs(lc) < (isLarge ? 45 : 60)) apcaFailures++;
    const ratio = s.wcag2Ratio ?? computeWcag2Ratio(s.fg, s.bg);
    if (ratio === null) continue;
    failing.push({ sample: idx, wcag2Ratio: ratio, apcaLc: lc });
  }
  return { contrastSamples, contrast: { wcag2Failures, apcaFailures, failing } };
}

/** The in-world runner: runs the bundled axe, reduces its output in the page, then tears axe down. */
function axeRunnerScript(collectSrc: string): string {
  return `(async function () {
    var axeRef = window.axe;
    if (!axeRef || typeof axeRef.run !== 'function') throw new Error('axe not loaded');
    var maxBoxes = ${MAX_BOXES_PER_RULE};
    var maxSamples = ${MAX_CONTRAST_SAMPLES};
    try {
      axeRef.configure({ allowedOrigins: ['<same_origin>'], branding: { application: 'ariadne' } });
      var res = await axeRef.run(document, ${JSON.stringify(AXE_RUN_OPTIONS)});
      var controlMap = (${collectSrc})({ controlMap: true });
      function findControlKey(el) {
        for (var cur = el; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
          if (controlMap && controlMap.has(cur)) return controlMap.get(cur);
        }
        return null;
      }
      function resolveTarget(target) {
        if (!Array.isArray(target) || target.length !== 1 || typeof target[0] !== 'string') return { el: null, box: null };
        var el = null;
        try { el = document.querySelector(target[0]); } catch (_) { el = null; }
        if (!el) return { el: null, box: null };
        var r = el.getBoundingClientRect();
        var w = Math.round(r.width), h = Math.round(r.height);
        if (w <= 0 || h <= 0) return { el: el, box: null };
        return {
          el: el,
          box: { x: Math.round(r.left + window.scrollX), y: Math.round(r.top + window.scrollY), width: w, height: h }
        };
      }
      function extractFont(el) {
        var cs = getComputedStyle(el);
        var fs = Math.round((parseFloat(cs.fontSize) || 0) * 100) / 100;
        var fw = parseInt(cs.fontWeight, 10);
        if (isNaN(fw)) fw = cs.fontWeight === 'bold' ? 700 : 400;
        return { fontSizePx: fs, fontWeight: fw, color: cs.color || '' };
      }
      function firstData(node) {
        var anyArr = Array.isArray(node.any) ? node.any : [];
        for (var a = 0; a < anyArr.length; a++) {
          if (anyArr[a] && anyArr[a].data && typeof anyArr[a].data === 'object') return anyArr[a].data;
        }
        return {};
      }
      var violations = [];
      var wcag2Failures = 0;
      var samples = [];
      var vList = Array.isArray(res.violations) ? res.violations : [];
      for (var i = 0; i < vList.length; i++) {
        var v = vList[i];
        var nodes = Array.isArray(v.nodes) ? v.nodes : [];
        var boxes = [];
        for (var j = 0; j < nodes.length && boxes.length < maxBoxes; j++) {
          var resolved = resolveTarget(nodes[j].target);
          if (resolved.box !== null) boxes.push(resolved.box);
        }
        violations.push({ rule: String(v.id), impact: v.impact || null, count: nodes.length, boxes: boxes });
        if (v.id === 'color-contrast') {
          wcag2Failures = nodes.length;
          for (var k = 0; k < nodes.length && samples.length < maxSamples; k++) {
            var data = firstData(nodes[k]);
            var rNode = resolveTarget(nodes[k].target);
            if (rNode.box === null) continue;
            var font = extractFont(rNode.el);
            samples.push({
              fg: typeof data.fgColor === 'string' ? data.fgColor : font.color,
              bg: typeof data.bgColor === 'string' ? data.bgColor : '',
              fontSizePx: font.fontSizePx,
              fontWeight: font.fontWeight,
              box: rNode.box,
              controlKey: findControlKey(rNode.el),
              failing: true,
              wcag2Ratio: typeof data.contrastRatio === 'number' ? Math.round(data.contrastRatio * 100) / 100 : null
            });
          }
        }
      }
      // color-contrast "incomplete" (needs review): axe could not settle one solid background
      // (gradient, image, overlap, pseudo content). Recorded with bg "" so a reader has the box.
      var incList = Array.isArray(res.incomplete) ? res.incomplete : [];
      for (var m = 0; m < incList.length; m++) {
        var inc = incList[m];
        if (inc.id !== 'color-contrast') continue;
        var iNodes = Array.isArray(inc.nodes) ? inc.nodes : [];
        for (var p = 0; p < iNodes.length && samples.length < maxSamples; p++) {
          var iData = firstData(iNodes[p]);
          var irNode = resolveTarget(iNodes[p].target);
          if (irNode.box === null) continue;
          var iFont = extractFont(irNode.el);
          samples.push({
            fg: typeof iData.fgColor === 'string' ? iData.fgColor : iFont.color,
            bg: '',
            fontSizePx: iFont.fontSizePx,
            fontWeight: iFont.fontWeight,
            box: irNode.box,
            controlKey: findControlKey(irNode.el),
            failing: false,
            wcag2Ratio: null
          });
        }
      }
      return { version: String(axeRef.version || ''), violations: violations, wcag2Failures: wcag2Failures, samples: samples };
    } finally {
      try { if (typeof axeRef.teardown === 'function') axeRef.teardown(); } catch (_) {}
      try { delete window.axe; } catch (_) { window.axe = undefined; }
    }
  })()`;
}

/**
 * Evaluates `expression` (then `script`) in a fresh isolated world of the page's main frame, over a
 * CDP session of its own that is always detached. The isolated world shares the page's DOM and
 * layout (document, getComputedStyle, getBoundingClientRect, querySelector all see the same nodes)
 * but none of its JavaScript: the page's own `window.axe`, prototypes and globals are invisible to
 * it, and nothing it defines is visible to the page.
 * unbounded-ok: its one caller (runInPageAxe) runs only inside Crawler.bounded('axe'), which races it against the axe bound and the page dying.
 */
async function evaluateInIsolatedWorld(page: Page, setup: string, script: string, signal?: AbortSignal): Promise<unknown> {
  if (signal?.aborted) throw new AxeRunError('timed out');
  const cdp = await page.context().newCDPSession(page);
  const onAbort = () => { void cdp.detach().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw new AxeRunError('timed out');
    const tree = await cdp.send('Page.getFrameTree');
    const world = await cdp.send('Page.createIsolatedWorld', {
      frameId: tree.frameTree.frame.id,
      worldName: AXE_WORLD_NAME,
      grantUniveralAccess: false,
    });
    const contextId = world.executionContextId;
    const loaded = await cdp.send('Runtime.evaluate', { expression: setup, contextId, returnByValue: true, silent: true });
    if (loaded.exceptionDetails) throw new AxeRunError('axe failed');
    const out = await cdp.send('Runtime.evaluate', { expression: script, contextId, awaitPromise: true, returnByValue: true, silent: true });
    if (out.exceptionDetails) throw new AxeRunError('axe failed');
    return out.result.value;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await cdp.detach().catch(() => {});
  }
}

/**
 * Runs the bundled axe-core (read from Node, never fetched) inside an isolated world of the
 * already-open Playwright page: zero network requests (preload and iframes off), zero helper pages,
 * the page's own `window.axe` neither used nor touched, nothing left on the page afterwards, and the
 * raw axe output reduced in-page and validated in Node. Returns Schema v2 `StateAudits` (with
 * `rawPath: null`, `ibm: null`) and `ContrastSample[]` with redacted control keys. Throws AxeRunError
 * (fixed message) when axe fails or its output is not valid.
 * unbounded-ok: its caller bounds it (Crawler.collectAxe, bounded('axe') with min(10 s, the page-step bound)).
 */
export async function runInPageAxe(page: Page, collectSrc: string, signal?: AbortSignal): Promise<InPageAxeResult> {
  const t0 = performance.now();
  const raw = validateRawAxe(await evaluateInIsolatedWorld(page, getAxeSource(), axeRunnerScript(collectSrc), signal));
  const axeMs = performance.now() - t0;

  const { contrastSamples, contrast } = summarizeContrast(raw.samples, raw.wcag2Failures);

  return {
    audits: {
      engines: {
        axe: {
          engine: 'axe',
          version: AXE_VERSION,
          sec: msToSec(axeMs),
          violations: raw.violations,
          rawPath: null,
          error: null,
        },
        ibm: null,
      },
      contrast,
    },
    contrastSamples,
    axeMs,
  };
}

/** The `audits` of a state whose axe step failed: no violations, a fixed error string, no contrast summary. */
export function failedAxeAudits(code: AxeErrorCode, ms: number): StateAudits {
  return {
    engines: {
      axe: { engine: 'axe', version: AXE_VERSION, sec: msToSec(ms), violations: [], rawPath: null, error: code },
      ibm: null,
    },
    contrast: null,
  };
}
