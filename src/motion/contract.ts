// Contracts Q5 and Q6 (D22, motion grading, beta): the sibling artifacts `motion.json` and
// `motion-edges.json` in a run folder, beside graph.json. Types, strict readers and atomic writers only:
// the motion pass (`ariadne motion`) writes Q5, the crawler writes Q6 when `motion.observeCrawl` is on.
// Neither touches graph.json, SQL_SCHEMA, SCHEMA_VERSION or CrawlStats (docs/graph-schema.md).
//
// Version rule (as Q1 and Q2): a reader refuses an unknown `schema` or `kind` with an Unsupported...Error
// naming the file; a field added in a later revision is optional with a default, so a reader ignores
// fields it does not know. A writer refuses anything its own reader would refuse, so nothing invalid is
// ever written. An absent file means "motion not measured" (the readers return null), never an error.
//
// Privacy: the only free strings are CSS names and easings, `Control.key` values (written in their
// sanitised form, sanitizeQualityControlKey), reasons and finding evidence. Each is bounded, carries no
// control or format character (C12), and is refused when it holds an e-mail address, query text, a
// cookie name or a credential (src/quality/findings-format.ts).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Box } from '../model.ts';
import { writePrivateAtomic } from '../paths.ts';
import { credentialIn, EVIDENCE_MAX, FORBIDDEN_CHAR, secretIn } from '../quality/findings-format.ts';
import { isSnapshotId, isStateId } from '../read/validate.ts';

export const MOTION_FILE = 'motion.json';
export const MOTION_SCHEMA = 1;
export const MOTION_KIND = 'ariadne-quality-motion';

export const MOTION_EDGES_FILE = 'motion-edges.json';
export const MOTION_EDGES_SCHEMA = 1;
export const MOTION_EDGES_KIND = 'ariadne-quality-motion-edges';

/**
 * The motion checks of D22 (design discussion 3.5). `motion-flight` comes from crawl observation (Q6).
 * `motion-transition-all` (PANT-3585) flags a hover or focus control whose computed `transition-property`
 * is `all`; its source is the Vercel Web Interface Guidelines (MIT), Animations: "Never `transition: all`."
 */
export const MOTION_CHECKS = [
  'motion-reduced-motion', 'motion-autoplay', 'motion-slow', 'motion-far', 'motion-wild', 'motion-snap',
  'motion-layout', 'motion-no-feedback', 'motion-flight', 'motion-transition-all',
] as const;
export type MotionCheckId = (typeof MOTION_CHECKS)[number];

/**
 * `decisive` (rule-determined) and `advisory` (shown, needs a person); there is no judge class. `preference`
 * is a finding a named owner preference allows (design 3.10, story motion-human-preference): shown, never
 * counted with the decisive ones. It is part of schema 1 so that story needs no bump.
 */
export const MOTION_FINDING_CLASSES = ['decisive', 'advisory', 'preference'] as const;
export type MotionFindingClass = (typeof MOTION_FINDING_CLASSES)[number];
export const MOTION_SEVERITIES = ['major', 'minor', 'info'] as const;
export type MotionSeverity = (typeof MOTION_SEVERITIES)[number];

export const MOTION_PROBE_TYPES = ['load', 'hover', 'focus'] as const;
export type MotionProbeType = (typeof MOTION_PROBE_TYPES)[number];
/** Frequency class (design 3.4): `load` is always `once`. */
export const MOTION_FREQUENCY_CLASSES = ['once', 'frequent', 'occasional'] as const;
export type MotionFrequencyClass = (typeof MOTION_FREQUENCY_CLASSES)[number];
export const MOTION_ANIMATION_TYPES = ['css-transition', 'css-animation', 'web-animation'] as const;
export type MotionAnimationType = (typeof MOTION_ANIMATION_TYPES)[number];
export const MOTION_EDGE_ACTIONS = ['click', 'select', 'type', 'navigate'] as const;
export type MotionEdgeAction = (typeof MOTION_EDGE_ACTIONS)[number];

/** A probe id: `load`, or `hover-` / `focus-` and 12 hex of the sanitised control key (motionProbeId). Safe as a path segment. */
export const MOTION_PROBE_ID_RE = /^(load|(hover|focus)-[0-9a-f]{12})$/;
/** A Q6 edge record id: `e-` and 12 hex (motionEdgeId). */
export const MOTION_EDGE_ID_RE = /^e-[0-9a-f]{12}$/;
/** A motion finding id: `m-` and 12 hex. */
export const MOTION_FINDING_ID_RE = /^m-[0-9a-f]{12}$/;
/** A frame file name inside `motion/<stateId>/<probeId>/`. */
export const MOTION_FRAME_NAME_RE = /^[a-z0-9][a-z0-9-]{0,31}\.(png|webp)$/;

/** Longest CSS name, easing, `Control.key` or `crawler` string a file may hold. */
const TEXT_MAX = 300;

// ---------- Shared parts ----------

/** Keyframe extents of one animation. Each is null when the keyframes do not animate it. */
export interface KeyframeExtents {
  /** Largest translate distance (px) between any two keyframes. */
  translate_px: number | null;
  /** [min, max] scale across the keyframes. */
  scale: [number, number] | null;
  /** [min, max] opacity across the keyframes. */
  opacity: [number, number] | null;
  /** Largest rotation (degrees, absolute) across the keyframes. */
  rotate_deg: number | null;
}

/** The element an animation runs on, as the autoplay check needs it (design 3.5 exemptions). */
export interface MotionElement {
  role: string | null;
  box: Box | null;
  /** aria-busy="true" on it or an ancestor. */
  busy: boolean;
  /** A pause control in the same landmark: a button or switch named /pause|stop/i, or one with aria-pressed. */
  pause_control: boolean;
}

/** One animation as declared (getTiming / getKeyframes): never measured from wall-clock frames. */
export interface DeclaredAnimation {
  type: MotionAnimationType;
  /** CSS animation name, transition property or Web Animation id; null when it has none. */
  name: string | null;
  /** Animated CSS properties, sorted. */
  properties: string[];
  duration_ms: number;
  delay_ms: number;
  /** null for infinite. */
  iterations: number | null;
  easing: string;
  /** Finished when read (a `load` probe lists finished animations by declared timing only, never rewound). */
  finished: boolean;
  extents: KeyframeExtents;
  /** The element it runs on: filled for `load` probes and Q6 records; null when it is the probe's control. */
  element: MotionElement | null;
}

// ---------- Q5: motion.json ----------

/** What one probe phase moved (design 3.3). Lengths in CSS px, times in ms, scale and opacity rest-relative. */
export interface MotionMeasures {
  total_ms: number;
  properties: string[];
  easings: string[];
  /** Largest finite iteration count (1 for a plain transition, 0 when nothing ran). */
  iterations: number;
  infinite: boolean;
  /** Largest travel of the target's centre from rest. */
  travel_px: number;
  /** Largest jump of transform or opacity with no transition while other properties transition. */
  snap_px: number;
  overshoot_px: number;
  /** [min, max] scale relative to rest ([1, 1] when unscaled). */
  scale_range: [number, number];
  /** [min, max] opacity relative to rest ([1, 1] when unchanged). */
  opacity_range: [number, number];
  rotate_deg: number;
  skew_deg: number;
  transform_3d: boolean;
  /** Hover only: the end transform differs between the two hover points. null for load and focus. */
  pointer_tracking: boolean | null;
  /** A keyframe or transition property among width, height, top, left, right, bottom, margin*, padding*, inset*. */
  animates_layout: boolean;
  /** Largest non-transform box change of any other visible element between rest and the settled end state. */
  neighbour_shift_px: number;
  /** Hover and focus: enter changed anything visible on the target. null for load. */
  feedback: boolean | null;
}

export interface MotionPhase {
  declared: DeclaredAnimation[];
  measures: MotionMeasures;
}

/** A filmstrip frame. `path` is relative to the run folder: `motion/<stateId>/<probeId>/<name>`. */
export interface MotionFrame {
  phase: 'enter' | 'exit';
  at_ms: number;
  path: string;
}

export interface MotionProbe {
  id: string;
  state: string;
  type: MotionProbeType;
  /** The probed control's key (sanitised); null for `load`. */
  control: string | null;
  frequency_class: MotionFrequencyClass;
  enter: MotionPhase;
  /** null for `load` (nothing to leave). */
  exit: MotionPhase | null;
  /** The enter phase again under prefers-reduced-motion: reduce; null when the reduce load was not run. */
  reduce: MotionPhase | null;
  /** Empty when the probe did not move (frames are taken only for probes that moved). */
  frames: MotionFrame[];
  /**
   * The control's computed transitions at rest (getComputedStyle `transition-property` paired with
   * `transition-duration`, the duration list repeated as CSS repeats it), in declared order; read by the same
   * probe that records declared timing, for `motion-transition-all`. The declared CSSTransitions cannot show
   * `all`: each names one expanded longhand. `all` is also the initial value, so a control with no transition
   * computes [{ property: 'all', duration_ms: 0 }]: only `all` with a duration above 0 is a transition on all.
   * null for `load`, or when the probe did not read it. Added after schema 1 shipped, so absent reads as null.
   */
  computed_transitions: ComputedTransition[] | null;
}

/** One entry of a control's computed transition list. */
export interface ComputedTransition {
  /** A CSS property name or `all`, as the browser serialises it. */
  property: string;
  duration_ms: number;
}

export interface MotionFinding {
  id: string;
  check: MotionCheckId;
  class: MotionFindingClass;
  severity: MotionSeverity;
  state: string;
  /** The probe it is about; null only for `motion-flight`. */
  probe: string | null;
  /** The Q6 edge record it is about (`motion-flight` only); null otherwise. */
  edge: string | null;
  evidence: string;
}

/** Pass stats: they live here, never in CrawlStats (D22). */
export interface MotionPassStats {
  started_at: string;
  updated_at: string;
  /** False while a pass is stopped half way; `ariadne motion` resumes from this file. */
  complete: boolean;
  sessions: number;
  states_total: number;
  states_measured: number;
  probes: number;
  frames: number;
  /** Total settle wait, and how many state loads reached settleCapMs. */
  settle_ms: number;
  settle_capped: number;
  /** Requests the probe interceptor aborted. */
  blocked_requests: number;
  limits: { max_states: number; max_probes_per_state: number; settle_cap_ms: number };
}

export interface MotionFile {
  schema: typeof MOTION_SCHEMA;
  kind: typeof MOTION_KIND;
  /** snapshotId. */
  run: string;
  /** ariadneVersion of the pass that wrote it. */
  crawler: string;
  /** MOTION_RULES_VERSION (semver) of the checks that wrote `findings`; null before any check ran. */
  rules_version: string | null;
  stats: MotionPassStats;
  probes: MotionProbe[];
  findings: MotionFinding[];
  /** States the pass could not load (no entryUrl, over maxStates). */
  not_reachable: { state: string; reason: string }[];
  /** Probes whose motion Ariadne cannot see (rAF, canvas, JS tweens; no :focus-visible). Never "no motion". */
  not_measurable: { state: string; probe: string; reason: string }[];
}

// ---------- Q6: motion-edges.json ----------

/** One press the crawler made anyway, and what it started animating (declared timing only, no frames). */
export interface MotionEdgeRecord {
  id: string;
  from: string;
  /** The state it led to; null when none was recorded. */
  to: string | null;
  action: MotionEdgeAction;
  /** The pressed control's key (sanitised); null for a navigate action. */
  control: string | null;
  started: DeclaredAnimation[];
}

/** Observation stats: they live here, never in CrawlStats (D22). */
export interface MotionEdgesStats {
  started_at: string;
  updated_at: string;
  sessions: number;
  presses_observed: number;
  animations: number;
  /** Time spent reading timing and keyframes after presses. */
  observe_ms: number;
}

export interface MotionEdgesFile {
  schema: typeof MOTION_EDGES_SCHEMA;
  kind: typeof MOTION_EDGES_KIND;
  run: string;
  crawler: string;
  /** Observation works signed in; it never records images. */
  signed_in: boolean;
  stats: MotionEdgesStats;
  edges: MotionEdgeRecord[];
}

// ---------- Errors ----------

/** A motion artifact that breaks its contract (malformed JSON, a missing or wrong field). */
export class MotionContractError extends Error {}
/** motion.json has a `schema` or `kind` this code does not read. */
export class UnsupportedMotionError extends MotionContractError {}
/** motion-edges.json has a `schema` or `kind` this code does not read. */
export class UnsupportedMotionEdgesError extends MotionContractError {}

// ---------- Ids ----------

function hex12(parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 12);
}

/** The probe id for a probe type and its control's sanitised key (`load` has none). */
export function motionProbeId(type: MotionProbeType, control: string | null): string {
  if (type === 'load') return 'load';
  if (control === null) throw new MotionContractError(`a ${type} probe needs a control key`);
  return `${type}-${hex12([type, control])}`;
}

/** The Q6 record id of a press: from, action, control and to. */
export function motionEdgeId(from: string, action: MotionEdgeAction, control: string | null, to: string | null): string {
  return `e-${hex12([from, action, control, to])}`;
}

/** The id of a motion finding: run, state, probe or edge, and check. */
export function motionFindingId(run: string, state: string, at: string, check: MotionCheckId): string {
  return `m-${hex12([run, state, at, check])}`;
}

export function isMotionProbeId(v: unknown): v is string {
  return typeof v === 'string' && MOTION_PROBE_ID_RE.test(v);
}

// ---------- Validation ----------

type Obj = Record<string, unknown>;

function isPlainObject(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The field checks of one file: every message starts with the file's name. */
class Check {
  constructor(private readonly file: string) {}

  fail(field: string, rule: string): never {
    throw new MotionContractError(`${this.file} ${field} ${rule}`);
  }

  obj(v: unknown, field: string): Obj {
    if (!isPlainObject(v)) this.fail(field, 'must be an object');
    return v;
  }

  arr(v: unknown, field: string): unknown[] {
    if (!Array.isArray(v)) this.fail(field, 'must be an array');
    return v;
  }

  bool(v: unknown, field: string): boolean {
    if (typeof v !== 'boolean') this.fail(field, 'must be true or false');
    return v;
  }

  num(v: unknown, field: string, min = 0): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min) this.fail(field, `must be a finite number >= ${min}`);
    return v;
  }

  finite(v: unknown, field: string): number {
    if (typeof v !== 'number' || !Number.isFinite(v)) this.fail(field, 'must be a finite number');
    return v;
  }

  int(v: unknown, field: string, min = 0): number {
    if (!Number.isSafeInteger(v) || (v as number) < min) this.fail(field, `must be a whole number >= ${min}`);
    return v as number;
  }

  range(v: unknown, field: string): [number, number] {
    if (!Array.isArray(v) || v.length !== 2) this.fail(field, 'must be [min, max]');
    const lo = this.finite(v[0], `${field}[0]`);
    const hi = this.finite(v[1], `${field}[1]`);
    if (lo > hi) this.fail(field, `must be [min, max] with min <= max (got [${lo}, ${hi}])`);
    return [lo, hi];
  }

  oneOf<T extends string>(v: unknown, field: string, known: readonly T[]): T {
    if (typeof v !== 'string' || !(known as readonly string[]).includes(v)) this.fail(field, `must be one of ${known.join(', ')} (got ${JSON.stringify(v)})`);
    return v as T;
  }

  /** Bounded text with no control or format character and no private data. */
  text(v: unknown, field: string, max = TEXT_MAX): string {
    if (typeof v !== 'string' || v.trim() === '') this.fail(field, 'must be a non-empty string');
    if ([...v].length > max) this.fail(field, `is longer than ${max} characters`);
    if (FORBIDDEN_CHAR.test(v)) this.fail(field, 'contains a control, format or line-separator character');
    const secret = secretIn(v, null) ?? credentialIn(v);
    if (secret !== null) this.fail(field, `holds ${secret}`);
    return v;
  }

  textOrNull(v: unknown, field: string, max = TEXT_MAX): string | null {
    return v === null ? null : this.text(v, field, max);
  }

  strings(v: unknown, field: string): string[] {
    return this.arr(v, field).map((s, i) => this.text(s, `${field}[${i}]`));
  }

  time(v: unknown, field: string): string {
    if (typeof v !== 'string' || v.length > 40 || Number.isNaN(Date.parse(v))) this.fail(field, 'must be an ISO 8601 time');
    return v;
  }

  stateId(v: unknown, field: string): string {
    if (!isStateId(v)) this.fail(field, `must be a state id (16 lower-case hex; got ${JSON.stringify(v)})`);
    return v;
  }

  run(v: unknown, expectedRun: string | undefined): string {
    if (!isSnapshotId(v)) this.fail('run', `must be a snapshot id (got ${JSON.stringify(v)})`);
    if (expectedRun !== undefined && v !== expectedRun) throw new MotionContractError(`${this.file} is for run ${v}, not ${expectedRun}`);
    return v;
  }

  box(v: unknown, field: string): Box {
    const o = this.obj(v, field);
    return {
      x: this.finite(o.x, `${field}.x`),
      y: this.finite(o.y, `${field}.y`),
      width: this.num(o.width, `${field}.width`),
      height: this.num(o.height, `${field}.height`),
    };
  }

  rangeOrNull(v: unknown, field: string): [number, number] | null {
    return v === null ? null : this.range(v, field);
  }

  numOrNull(v: unknown, field: string): number | null {
    return v === null ? null : this.num(v, field);
  }

  extents(v: unknown, field: string): KeyframeExtents {
    const o = this.obj(v, field);
    return {
      translate_px: this.numOrNull(o.translate_px, `${field}.translate_px`),
      scale: this.rangeOrNull(o.scale, `${field}.scale`),
      opacity: this.rangeOrNull(o.opacity, `${field}.opacity`),
      rotate_deg: this.numOrNull(o.rotate_deg, `${field}.rotate_deg`),
    };
  }

  element(v: unknown, field: string): MotionElement | null {
    if (v === null) return null;
    const o = this.obj(v, field);
    return {
      role: this.textOrNull(o.role, `${field}.role`, 64),
      box: o.box === null ? null : this.box(o.box, `${field}.box`),
      busy: this.bool(o.busy, `${field}.busy`),
      pause_control: this.bool(o.pause_control, `${field}.pause_control`),
    };
  }

  declared(v: unknown, field: string): DeclaredAnimation {
    const o = this.obj(v, field);
    return {
      type: this.oneOf(o.type, `${field}.type`, MOTION_ANIMATION_TYPES),
      name: this.textOrNull(o.name, `${field}.name`),
      properties: this.strings(o.properties, `${field}.properties`),
      duration_ms: this.num(o.duration_ms, `${field}.duration_ms`),
      delay_ms: this.finite(o.delay_ms, `${field}.delay_ms`),
      iterations: o.iterations === null ? null : this.num(o.iterations, `${field}.iterations`),
      easing: this.text(o.easing, `${field}.easing`),
      finished: this.bool(o.finished, `${field}.finished`),
      extents: this.extents(o.extents, `${field}.extents`),
      element: this.element(o.element, `${field}.element`),
    };
  }

  declaredList(v: unknown, field: string): DeclaredAnimation[] {
    return this.arr(v, field).map((d, i) => this.declared(d, `${field}[${i}]`));
  }

  measures(v: unknown, field: string, type: MotionProbeType): MotionMeasures {
    const o = this.obj(v, field);
    const m: MotionMeasures = {
      total_ms: this.num(o.total_ms, `${field}.total_ms`),
      properties: this.strings(o.properties, `${field}.properties`),
      easings: this.strings(o.easings, `${field}.easings`),
      iterations: this.int(o.iterations, `${field}.iterations`),
      infinite: this.bool(o.infinite, `${field}.infinite`),
      travel_px: this.num(o.travel_px, `${field}.travel_px`),
      snap_px: this.num(o.snap_px, `${field}.snap_px`),
      overshoot_px: this.num(o.overshoot_px, `${field}.overshoot_px`),
      scale_range: this.range(o.scale_range, `${field}.scale_range`),
      opacity_range: this.range(o.opacity_range, `${field}.opacity_range`),
      rotate_deg: this.num(o.rotate_deg, `${field}.rotate_deg`),
      skew_deg: this.num(o.skew_deg, `${field}.skew_deg`),
      transform_3d: this.bool(o.transform_3d, `${field}.transform_3d`),
      pointer_tracking: o.pointer_tracking === null ? null : this.bool(o.pointer_tracking, `${field}.pointer_tracking`),
      animates_layout: this.bool(o.animates_layout, `${field}.animates_layout`),
      neighbour_shift_px: this.num(o.neighbour_shift_px, `${field}.neighbour_shift_px`),
      feedback: o.feedback === null ? null : this.bool(o.feedback, `${field}.feedback`),
    };
    if (type !== 'hover' && m.pointer_tracking !== null) this.fail(`${field}.pointer_tracking`, `must be null for a ${type} probe (it is measured on hover only)`);
    if (type === 'load' && m.feedback !== null) this.fail(`${field}.feedback`, 'must be null for a load probe');
    return m;
  }

  phase(v: unknown, field: string, type: MotionProbeType): MotionPhase {
    const o = this.obj(v, field);
    return { declared: this.declaredList(o.declared, `${field}.declared`), measures: this.measures(o.measures, `${field}.measures`, type) };
  }
}

function parseJson(text: string, file: string): Obj {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new MotionContractError(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  if (!isPlainObject(raw)) throw new MotionContractError(`${file} must be a JSON object`);
  return raw;
}

function probe(c: Check, v: unknown, field: string): MotionProbe {
  const o = c.obj(v, field);
  const type = c.oneOf(o.type, `${field}.type`, MOTION_PROBE_TYPES);
  const state = c.stateId(o.state, `${field}.state`);
  const control = c.textOrNull(o.control, `${field}.control`);
  if ((type === 'load') !== (control === null)) c.fail(`${field}.control`, type === 'load' ? 'must be null for a load probe' : `is required for a ${type} probe`);
  if (!isMotionProbeId(o.id) || (type === 'load') !== (o.id === 'load') || (type !== 'load' && !o.id.startsWith(`${type}-`))) {
    c.fail(`${field}.id`, `must be "load" for a load probe, else "${type}-" and 12 hex (got ${JSON.stringify(o.id)})`);
  }
  const id = o.id as string;
  const frequency_class = c.oneOf(o.frequency_class, `${field}.frequency_class`, MOTION_FREQUENCY_CLASSES);
  if ((type === 'load') !== (frequency_class === 'once')) c.fail(`${field}.frequency_class`, 'must be "once" for a load probe and only for it (design 3.4)');
  const exit = o.exit === null ? null : c.phase(o.exit, `${field}.exit`, type);
  if (type === 'load' && exit !== null) c.fail(`${field}.exit`, 'must be null for a load probe');
  const frames = c.arr(o.frames, `${field}.frames`).map((f, i): MotionFrame => {
    const ff = c.obj(f, `${field}.frames[${i}]`);
    const path = ff.path;
    const prefix = `motion/${state}/${id}/`;
    if (typeof path !== 'string' || !path.startsWith(prefix) || !MOTION_FRAME_NAME_RE.test(path.slice(prefix.length))) {
      c.fail(`${field}.frames[${i}].path`, `must be ${prefix}<name>.png|webp (got ${JSON.stringify(path)})`);
    }
    return {
      phase: c.oneOf(ff.phase, `${field}.frames[${i}].phase`, ['enter', 'exit'] as const),
      at_ms: c.num(ff.at_ms, `${field}.frames[${i}].at_ms`),
      path,
    };
  });
  const computed_transitions = o.computed_transitions === undefined || o.computed_transitions === null ? null
    : c.arr(o.computed_transitions, `${field}.computed_transitions`).map((t, i): ComputedTransition => {
      const tt = c.obj(t, `${field}.computed_transitions[${i}]`);
      return {
        property: c.text(tt.property, `${field}.computed_transitions[${i}].property`, 64),
        duration_ms: c.num(tt.duration_ms, `${field}.computed_transitions[${i}].duration_ms`),
      };
    });
  if (type === 'load' && computed_transitions !== null) c.fail(`${field}.computed_transitions`, 'must be null for a load probe (it has no control)');
  return {
    id, state, type, control, frequency_class,
    enter: c.phase(o.enter, `${field}.enter`, type),
    exit,
    reduce: o.reduce === null ? null : c.phase(o.reduce, `${field}.reduce`, type),
    frames,
    computed_transitions,
  };
}

function finding(c: Check, v: unknown, field: string): MotionFinding {
  const o = c.obj(v, field);
  if (typeof o.id !== 'string' || !MOTION_FINDING_ID_RE.test(o.id)) c.fail(`${field}.id`, 'must be "m-" and 12 hex');
  const check = c.oneOf(o.check, `${field}.check`, MOTION_CHECKS);
  const probeId = o.probe === null ? null : o.probe;
  const edge = o.edge === null ? null : o.edge;
  if (check === 'motion-flight') {
    if (probeId !== null) c.fail(`${field}.probe`, 'must be null for motion-flight (it is about a crawl press)');
    if (typeof edge !== 'string' || !MOTION_EDGE_ID_RE.test(edge)) c.fail(`${field}.edge`, 'must be a Q6 edge record id ("e-" and 12 hex) for motion-flight');
  } else {
    if (!isMotionProbeId(probeId)) c.fail(`${field}.probe`, `must be a probe id for ${check}`);
    if (edge !== null) c.fail(`${field}.edge`, `must be null for ${check}`);
  }
  return {
    id: o.id as string,
    check,
    class: c.oneOf(o.class, `${field}.class`, MOTION_FINDING_CLASSES),
    severity: c.oneOf(o.severity, `${field}.severity`, MOTION_SEVERITIES),
    state: c.stateId(o.state, `${field}.state`),
    probe: probeId as string | null,
    edge: edge as string | null,
    evidence: c.text(o.evidence, `${field}.evidence`, EVIDENCE_MAX),
  };
}

function passStats(c: Check, v: unknown): MotionPassStats {
  const o = c.obj(v, 'stats');
  const l = c.obj(o.limits, 'stats.limits');
  return {
    started_at: c.time(o.started_at, 'stats.started_at'),
    updated_at: c.time(o.updated_at, 'stats.updated_at'),
    complete: c.bool(o.complete, 'stats.complete'),
    sessions: c.int(o.sessions, 'stats.sessions'),
    states_total: c.int(o.states_total, 'stats.states_total'),
    states_measured: c.int(o.states_measured, 'stats.states_measured'),
    probes: c.int(o.probes, 'stats.probes'),
    frames: c.int(o.frames, 'stats.frames'),
    settle_ms: c.num(o.settle_ms, 'stats.settle_ms'),
    settle_capped: c.int(o.settle_capped, 'stats.settle_capped'),
    blocked_requests: c.int(o.blocked_requests, 'stats.blocked_requests'),
    limits: {
      max_states: c.int(l.max_states, 'stats.limits.max_states', 1),
      max_probes_per_state: c.int(l.max_probes_per_state, 'stats.limits.max_probes_per_state', 1),
      settle_cap_ms: c.int(l.settle_cap_ms, 'stats.limits.settle_cap_ms'),
    },
  };
}

/**
 * Parses a Contract Q5 motion.json. `file` names it in every message (default `motion.json`); with
 * `expectedRun` the file must be for that snapshot. Throws UnsupportedMotionError for another schema or
 * kind, and MotionContractError for anything else wrong. Unknown fields are dropped (version rule).
 */
export function parseMotionFile(text: string, file = MOTION_FILE, expectedRun?: string): MotionFile {
  const raw = parseJson(text, file);
  if (raw.schema !== MOTION_SCHEMA) throw new UnsupportedMotionError(`Unsupported ${file}: schema ${JSON.stringify(raw.schema)} (expected ${MOTION_SCHEMA})`);
  if (raw.kind !== MOTION_KIND) throw new UnsupportedMotionError(`Unsupported ${file}: kind ${JSON.stringify(raw.kind)} (expected ${MOTION_KIND})`);
  const c = new Check(file);
  const run = c.run(raw.run, expectedRun);
  const rulesVersion = raw.rules_version;
  if (rulesVersion !== null && !(typeof rulesVersion === 'string' && /^\d+\.\d+\.\d+$/.test(rulesVersion))) c.fail('rules_version', 'must be a semver string (MOTION_RULES_VERSION) or null');
  const probes = c.arr(raw.probes, 'probes').map((p, i) => probe(c, p, `probes[${i}]`));
  const ids = new Set<string>();
  for (const [i, p] of probes.entries()) {
    const key = `${p.state}/${p.id}`;
    if (ids.has(key)) c.fail(`probes[${i}]`, `repeats probe ${p.id} of state ${p.state}`);
    ids.add(key);
  }
  return {
    schema: MOTION_SCHEMA,
    kind: MOTION_KIND,
    run,
    crawler: c.text(raw.crawler, 'crawler'),
    rules_version: rulesVersion as string | null,
    stats: passStats(c, raw.stats),
    probes,
    findings: c.arr(raw.findings, 'findings').map((f, i) => finding(c, f, `findings[${i}]`)),
    not_reachable: c.arr(raw.not_reachable, 'not_reachable').map((v, i) => {
      const o = c.obj(v, `not_reachable[${i}]`);
      return { state: c.stateId(o.state, `not_reachable[${i}].state`), reason: c.text(o.reason, `not_reachable[${i}].reason`) };
    }),
    not_measurable: c.arr(raw.not_measurable, 'not_measurable').map((v, i) => {
      const o = c.obj(v, `not_measurable[${i}]`);
      const probeId = o.probe;
      if (!isMotionProbeId(probeId)) c.fail(`not_measurable[${i}].probe`, 'must be a probe id');
      return { state: c.stateId(o.state, `not_measurable[${i}].state`), probe: probeId as string, reason: c.text(o.reason, `not_measurable[${i}].reason`) };
    }),
  };
}

/**
 * Parses a Contract Q6 motion-edges.json, as parseMotionFile does Q5. Throws UnsupportedMotionEdgesError
 * for another schema or kind, and MotionContractError for anything else wrong.
 */
export function parseMotionEdgesFile(text: string, file = MOTION_EDGES_FILE, expectedRun?: string): MotionEdgesFile {
  const raw = parseJson(text, file);
  if (raw.schema !== MOTION_EDGES_SCHEMA) throw new UnsupportedMotionEdgesError(`Unsupported ${file}: schema ${JSON.stringify(raw.schema)} (expected ${MOTION_EDGES_SCHEMA})`);
  if (raw.kind !== MOTION_EDGES_KIND) throw new UnsupportedMotionEdgesError(`Unsupported ${file}: kind ${JSON.stringify(raw.kind)} (expected ${MOTION_EDGES_KIND})`);
  const c = new Check(file);
  const run = c.run(raw.run, expectedRun);
  const s = c.obj(raw.stats, 'stats');
  const ids = new Set<string>();
  const edges = c.arr(raw.edges, 'edges').map((v, i): MotionEdgeRecord => {
    const f = `edges[${i}]`;
    const o = c.obj(v, f);
    const id = o.id;
    if (typeof id !== 'string' || !MOTION_EDGE_ID_RE.test(id)) c.fail(`${f}.id`, 'must be "e-" and 12 hex');
    if (ids.has(id as string)) c.fail(`${f}.id`, `repeats ${id as string}`);
    ids.add(id as string);
    const action = c.oneOf(o.action, `${f}.action`, MOTION_EDGE_ACTIONS);
    const control = c.textOrNull(o.control, `${f}.control`);
    if (action !== 'navigate' && control === null) c.fail(`${f}.control`, `is required for a ${action} press`);
    return {
      id: id as string,
      from: c.stateId(o.from, `${f}.from`),
      to: o.to === null ? null : c.stateId(o.to, `${f}.to`),
      action,
      control,
      started: c.declaredList(o.started, `${f}.started`),
    };
  });
  return {
    schema: MOTION_EDGES_SCHEMA,
    kind: MOTION_EDGES_KIND,
    run,
    crawler: c.text(raw.crawler, 'crawler'),
    signed_in: c.bool(raw.signed_in, 'signed_in'),
    stats: {
      started_at: c.time(s.started_at, 'stats.started_at'),
      updated_at: c.time(s.updated_at, 'stats.updated_at'),
      sessions: c.int(s.sessions, 'stats.sessions'),
      presses_observed: c.int(s.presses_observed, 'stats.presses_observed'),
      animations: c.int(s.animations, 'stats.animations'),
      observe_ms: c.num(s.observe_ms, 'stats.observe_ms'),
    },
    edges,
  };
}

// ---------- Files ----------

/** The file's text, or null when it does not exist (motion not measured). */
function readIfPresent(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

/** `<runDir>/motion.json`, or null when the run has none (motion not measured). Errors name the file. */
export function readMotionFile(runDir: string, expectedRun?: string): MotionFile | null {
  const path = join(runDir, MOTION_FILE);
  const text = readIfPresent(path);
  return text === null ? null : parseMotionFile(text, path, expectedRun);
}

/** `<runDir>/motion-edges.json`, or null when the run has none (crawl not observed). Errors name the file. */
export function readMotionEdgesFile(runDir: string, expectedRun?: string): MotionEdgesFile | null {
  const path = join(runDir, MOTION_EDGES_FILE);
  const text = readIfPresent(path);
  return text === null ? null : parseMotionEdgesFile(text, path, expectedRun);
}

/**
 * Writes `<runDir>/motion.json` atomically, mode 0600 (writePrivateAtomic). The file is checked by the
 * reader first: one the reader would refuse is a MotionContractError and nothing is written.
 */
export function writeMotionFile(runDir: string, file: MotionFile): void {
  const path = join(runDir, MOTION_FILE);
  const checked = parseMotionFile(JSON.stringify(file), path, file.run);
  writePrivateAtomic(path, `${JSON.stringify(checked, null, 2)}\n`);
}

/** Writes `<runDir>/motion-edges.json` atomically, mode 0600, as writeMotionFile does Q5. */
export function writeMotionEdgesFile(runDir: string, file: MotionEdgesFile): void {
  const path = join(runDir, MOTION_EDGES_FILE);
  const checked = parseMotionEdgesFile(JSON.stringify(file), path, file.run);
  writePrivateAtomic(path, `${JSON.stringify(checked, null, 2)}\n`);
}
