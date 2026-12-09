// Contract Q2: sibling <run folder>/quality-facts.json writer and reader (story quality-facts-collector).
// Single writer owned by the crawler (like suggestions.json): written atomically at every checkpoint
// and at finish, and reloaded on --resume so states collected in earlier sessions keep their facts.
//
// Version rule: a reader refuses an unknown `schema` or `kind`; any field added in a future minor
// revision is optional with a default. No text content, input value, cookie, storage or query text
// is ever written here.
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

export interface StateQualityFacts {
  scroll: { x: number; y: number };
  doc: { scrollWidth: number; clientWidth: number; scrollHeight: number };
  controls: Record<string, QualityControlFacts>;
  clipped: ClippedTextFact[];
  firstH1: Box | null;
  ms: { facts: number; axe: number };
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
  if (!isPlainObject(v.ms) || !isFiniteNum(v.ms.facts) || !isFiniteNum(v.ms.axe)) {
    throw new QualityFactsError(`${field}.ms must be { facts, axe }`);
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
    ms: { facts: v.ms.facts, axe: v.ms.axe },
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

// ---------- In-page quality module & axe-core runner ----------


/** Plain-JS in-page quality facts & geometry probe source (src/browser/quality.js). */
export const QUALITY_SRC = readFileSync(new URL('../browser/quality.js', import.meta.url), 'utf8').trim();

/** WCAG 2.2 AA rule tags run by the in-crawl axe pass (includes color-contrast and target-size). */
export const AXE_WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

/** Cap per-rule boxes and contrast samples per state so pathological pages stay bounded. */
const MAX_BOXES_PER_RULE = 200;
const MAX_CONTRAST_SAMPLES = 200;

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

function computeApcaLc(fg: string | null, bg: string | null): number | null {
  if (!fg || !bg) return null;
  try {
    return Math.round(new Color(bg).contrast(new Color(fg), 'APCA') * 10) / 10;
  } catch {
    return null;
  }
}

function msToSec(ms: number): number {
  return Math.round(ms * 1000) / 1e6;
}

interface RawAxeContrastSample {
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

/**
 * Evaluates axe-core from Node inside the already-open Playwright page (zero network requests,
 * zero helper pages, raw axe output discarded in-page). Returns Schema v2 `StateAudits` (with
 * `rawPath: null`, `ibm: null`) and `ContrastSample[]`.
 */
export async function runInPageAxe(page: Page, collectSrc: string): Promise<InPageAxeResult> {
  const t0 = performance.now();
  const hasAxe = await page.evaluate(() => typeof (window as unknown as { axe?: { run?: unknown } }).axe?.run === 'function');
  if (!hasAxe) {
    await page.evaluate(getAxeSource());
  }
  const script = `(async function () {
    var tags = ${JSON.stringify(AXE_WCAG_TAGS)};
    var maxBoxes = ${MAX_BOXES_PER_RULE};
    var maxSamples = ${MAX_CONTRAST_SAMPLES};
    window.axe.configure({
      allowedOrigins: ['<same_origin>'],
      branding: { application: 'ariadne' }
    });
    var res = await window.axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations', 'incomplete']
    });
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
      if (!el) return { fontSizePx: 0, fontWeight: 400 };
      var cs = getComputedStyle(el);
      var fs = Math.round((parseFloat(cs.fontSize) || 0) * 100) / 100;
      var fw = parseInt(cs.fontWeight, 10);
      if (isNaN(fw)) fw = cs.fontWeight === 'bold' ? 700 : 400;
      return { fontSizePx: fs, fontWeight: fw, color: cs.color || '' };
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
      violations.push({
        rule: String(v.id),
        impact: v.impact || null,
        count: nodes.length,
        boxes: boxes
      });
      if (v.id === 'color-contrast') {
        wcag2Failures = nodes.length;
        for (var k = 0; k < nodes.length && samples.length < maxSamples; k++) {
          var n = nodes[k];
          var anyArr = Array.isArray(n.any) ? n.any : [];
          var data = {};
          for (var a = 0; a < anyArr.length; a++) {
            if (anyArr[a] && anyArr[a].data) { data = anyArr[a].data; break; }
          }
          var rNode = resolveTarget(n.target);
          if (rNode.box === null) continue;
          var font = extractFont(rNode.el);
          samples.push({
            fg: typeof data.fgColor === 'string' ? data.fgColor : (font.color || ''),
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
    var incList = Array.isArray(res.incomplete) ? res.incomplete : [];
    for (var m = 0; m < incList.length; m++) {
      var inc = incList[m];
      if (inc.id !== 'color-contrast') continue;
      var iNodes = Array.isArray(inc.nodes) ? inc.nodes : [];
      for (var p = 0; p < iNodes.length && samples.length < maxSamples; p++) {
        var inNode = iNodes[p];
        var iAny = Array.isArray(inNode.any) ? inNode.any : [];
        var iData = {};
        for (var ia = 0; ia < iAny.length; ia++) {
          if (iAny[ia] && iAny[ia].data) { iData = iAny[ia].data; break; }
        }
        var irNode = resolveTarget(inNode.target);
        if (irNode.box === null) continue;
        var iFont = extractFont(irNode.el);
        samples.push({
          fg: typeof iData.fgColor === 'string' ? iData.fgColor : (iFont.color || ''),
          bg: typeof iData.bgColor === 'string' ? iData.bgColor : '',
          fontSizePx: iFont.fontSizePx,
          fontWeight: iFont.fontWeight,
          box: irNode.box,
          controlKey: findControlKey(irNode.el),
          failing: false,
          wcag2Ratio: null
        });
      }
    }
    return {
      version: (res.testEngine && res.testEngine.version) ? String(res.testEngine.version) : '',
      violations: violations,
      wcag2Failures: wcag2Failures,
      samples: samples
    };
  })()`;

  const raw = (await page.evaluate(script)) as RawAxeEvalResult;
  const axeMs = performance.now() - t0;

  const contrastSamples: ContrastSample[] = [];
  const failing: { sample: number; wcag2Ratio: number; apcaLc: number }[] = [];
  let apcaFailures = 0;

  for (const s of raw.samples) {
    const idx = contrastSamples.length;
    contrastSamples.push({
      fg: s.fg,
      bg: s.bg,
      fontSizePx: s.fontSizePx,
      fontWeight: s.fontWeight,
      box: s.box,
      controlKey: s.controlKey,
    });
    if (s.failing) {
      const lc = computeApcaLc(s.fg || null, s.bg || null) ?? 0;
      const isLarge = s.fontSizePx >= 24 || (s.fontSizePx >= 18.66 && s.fontWeight >= 700);
      if (Math.abs(lc) < (isLarge ? 45 : 60)) apcaFailures++;
      failing.push({
        sample: idx,
        wcag2Ratio: s.wcag2Ratio ?? 0,
        apcaLc: lc,
      });
    }
  }

  return {
    audits: {
      engines: {
        axe: {
          engine: 'axe',
          version: raw.version,
          sec: msToSec(axeMs),
          violations: raw.violations,
          rawPath: null,
          error: null,
        },
        ibm: null,
      },
      contrast: {
        wcag2Failures: raw.wcag2Failures,
        apcaFailures,
        failing,
      },
    },
    contrastSamples,
    axeMs,
  };
}
