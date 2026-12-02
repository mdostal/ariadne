// Contract C8: the priority frontier (D10) and checkpoint v2. The crawler explores known states in
// (priority desc, seq asc) order. priority = user + goal + novelty - depthPenalty:
//   user         the sum of the weights of every priority route rule whose pattern matches the route
//   goal         weights.goal x the goal scorer (src/crawl/walkthrough.ts in flows modes; 0 otherwise)
//   novelty      weights.novelty when the route template was not seen before this push
//   depthPenalty weights.depthPenalty x depth
// `bounded` mode forces novelty and depthPenalty to 0 (effectiveWeights), so a bounded crawl with no
// priorities and no flows orders by seq alone: the old FIFO (BFS). `flows` forces novelty to 0 and
// keeps depthPenalty (its soft maxDepth): with no goal, a pure depth penalty sorts by (depth, seq),
// which is that same FIFO order.
//
// R2 (determinism): only (priority, seq) order entries. seq is a per-snapshot counter, persisted in
// the checkpoint. Entries live in a sorted array (binary-search insertion): no heap, no Map
// iteration order and no clock enters the order, and the array serialises in order.
//
// Pure module: no Playwright, node:sqlite or path resolution (the read side may import its types).
import { ConfigError } from '../config.ts';
import { MAX_PRIORITY_WEIGHT, type PrioritiesFile } from '../measure/config.ts';
import { matchText, validateTextPattern } from '../measure/matcher.ts';
import type { CrawlMode, Graph } from '../model.ts';
import type { SignatureParts } from '../signature.ts';
import type { FlowProgress, Walkthrough } from './walkthrough.ts';

// ---------- C8 (verbatim) ----------

export interface FrontierEntry {
  stateId: string; priority: number;       // higher first
  seq: number;                             // discovery counter; ties broken by lower seq
  depth: number;
  parts: { user: number; goal: number; novelty: number; depthPenalty: number };
}
export interface FrontierWeights { goal: number; novelty: number; depthPenalty: number }  // config: frontier.*

// C7 Walkthrough, declared once in src/crawl/walkthrough.ts (crawl-mode-flows).
export type { Walkthrough } from './walkthrough.ts';

export interface CheckpointV2 {
  checkpointVersion: 2;
  graph: Graph; sigParts: Record<string, SignatureParts>;
  frontier: { entries: FrontierEntry[]; nextSeq: number; seenRouteTemplates: string[] };
  mode: CrawlMode; phase: 'flows' | 'full' | null;          // --flows-first progress
  configHash: string;
  /**
   * Additive to C8 (crawl-mode-full): hashMeasureConfig() of the measure config of the session that
   * wrote this checkpoint, or null without one. Absent from checkpoints written before it.
   */
  measureConfigHash?: string | null;
  overlayHash: string | null;
  chunk: { index: number; completed: number; startedAt: string;   // completed: the ONE chunk counter
           usage: { timeSec: number; newStates: number } };       // (per member snapshot)
  walkthroughs: Walkthrough[] | null;
  /**
   * Additive to C8 (crawl-mode-flows): the plateau bookkeeping per declared flow, in declaration
   * order, so a resumed flows-mode or --flows-first crawl continues the same count. Written only by
   * crawls that walk flows (after `walkthroughs`); absent otherwise.
   */
  flowProgress?: FlowProgress[];
  /**
   * Additive to C8 (triage t-042): per queued state, the confirmed attempts at it that ended in a page
   * timeout (MAX_STATE_TIMEOUT_ATTEMPTS give it up). An attempt no page load has confirmed yet is never
   * written, whatever ends the session. Written only when one is pending; absent otherwise.
   */
  timeoutAttempts?: Record<string, number>;
  /**
   * Additive to C8 (triage t-044): the app version the session that wrote this checkpoint recorded on
   * (read from the pages, never a --app-version label). A manual resume takes it as its reference.
   * Absent when none was known, and from checkpoints written before it.
   */
  appVersion?: string;
  /** Serialized LAST (checkpointVersion first): tail readers find it without parsing the graph. */
  totals: { states: number; timeSec: number };
}

// ---------- weights and parts ----------

export type PriorityRule = PrioritiesFile['rules'][number];

export const DEFAULT_FRONTIER_WEIGHTS: FrontierWeights = { goal: 1, novelty: 0.5, depthPenalty: 0.1 };

/**
 * The weights a mode actually uses (only the three weights, whatever else `w` holds): `bounded` keeps
 * goal and zeroes novelty and depthPenalty; `flows` keeps goal and depthPenalty (the soft maxDepth)
 * and zeroes novelty, so with no goal it orders like bounded; `full` uses `w` as configured.
 */
export function effectiveWeights(mode: CrawlMode, w: FrontierWeights): FrontierWeights {
  if (mode === 'bounded') return { goal: w.goal, novelty: 0, depthPenalty: 0 };
  if (mode === 'flows') return { goal: w.goal, novelty: 0, depthPenalty: w.depthPenalty };
  return { goal: w.goal, novelty: w.novelty, depthPenalty: w.depthPenalty };
}

/** priority = user + goal + novelty - depthPenalty. */
export function priorityOf(parts: FrontierEntry['parts']): number {
  return parts.user + parts.goal + parts.novelty - parts.depthPenalty;
}

/** What a goal scorer sees of a pushed state. */
export interface GoalContext { stateId: string; route: string; depth: number }
/** The pluggable goal heuristic (crawl-mode-flows). Its result is multiplied by weights.goal. */
export type GoalScorer = (ctx: GoalContext) => number;
/** The default goal scorer: no goal heuristic yet. */
export const zeroGoal: GoalScorer = () => 0;

/**
 * The user part for a route: the sum of the weights of every route rule whose pattern matches it
 * (matchText, kind 'route': linear globs, and `{ re }` only from tracked files through the linear
 * engine), plus every feature rule whose id equals `feature`, the state's live feature
 * (src/crawl/walkthrough.ts LiveFeatureMap). Without a feature, feature rules score 0.
 */
export function userPart(rules: readonly PriorityRule[], route: string, feature: string | null = null): number {
  let sum = 0;
  for (const r of rules) {
    if ('route' in r.match ? matchText(r.match.route, route, 'route') : feature !== null && r.match.feature === feature) sum += r.weight;
  }
  return sum;
}

/** A decimal number: optional sign, digits with an optional fraction (or a bare fraction), optional exponent. */
const WEIGHT_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Parses one `--priority <pattern=weight>` flag into a route rule. It splits at the LAST '=', so a
 * pattern may hold '=' (`/search?q=*=5`). The pattern is a plain TextPattern string (exact, or a glob
 * with at most MAX_GLOB_STARS '*'); `{ re }` is never accepted from a flag, and no RegExp is built from
 * it. The weight is a finite decimal number within +-MAX_PRIORITY_WEIGHT and may be negative. Throws ConfigError.
 */
export function parsePriorityFlag(flag: string): PriorityRule {
  const at = flag.lastIndexOf('=');
  if (at < 0) throw new ConfigError(`--priority ${JSON.stringify(flag)} must be <pattern>=<weight>`);
  const pattern = flag.slice(0, at);
  const text = flag.slice(at + 1).trim();
  validateTextPattern(pattern, { allowRegex: false }, `--priority ${JSON.stringify(flag)}: the pattern`);
  const weight = Number(text);
  if (!WEIGHT_RE.test(text) || !Number.isFinite(weight)) {
    throw new ConfigError(`--priority ${JSON.stringify(flag)}: the weight must be a finite number (got ${JSON.stringify(text)})`);
  }
  if (Math.abs(weight) > MAX_PRIORITY_WEIGHT) {
    throw new ConfigError(`--priority ${JSON.stringify(flag)}: the weight must be between -${MAX_PRIORITY_WEIGHT} and ${MAX_PRIORITY_WEIGHT} (got ${text})`);
  }
  return { match: { route: pattern }, weight };
}

// ---------- Frontier ----------

export interface FrontierOptions {
  /** Effective weights (see effectiveWeights). */
  weights: FrontierWeights;
  /** cfg.priorityRules: file rules, then CLI rules. */
  rules?: readonly PriorityRule[];
  goal?: GoalScorer;
  /** The live feature id of a pushed state, for `{ feature }` rules (crawl-mode-flows); default: none. */
  featureOf?: (ctx: GoalContext) => string | null;
}

export type FrontierJSON = CheckpointV2['frontier'];

/** True when `a` explores before `b`: higher priority first, then lower seq. */
function before(a: FrontierEntry, b: FrontierEntry): boolean {
  return a.priority !== b.priority ? a.priority > b.priority : a.seq < b.seq;
}

export class Frontier {
  private entries: FrontierEntry[] = [];
  private nextSeq = 0;
  private seen = new Set<string>();
  /** seenRouteTemplates in first-seen order (the Set is only for lookups). */
  private seenOrder: string[] = [];
  private readonly weights: FrontierWeights;
  private readonly rules: readonly PriorityRule[];
  private readonly goal: GoalScorer;
  private readonly featureOf: ((ctx: GoalContext) => string | null) | null;

  constructor(opts: FrontierOptions) {
    this.weights = { ...opts.weights };
    this.rules = opts.rules ?? [];
    this.goal = opts.goal ?? zeroGoal;
    this.featureOf = opts.featureOf ?? null;
  }

  get size(): number {
    return this.entries.length;
  }

  has(stateId: string): boolean {
    return this.entries.some((e) => e.stateId === stateId);
  }

  /** The entry that explores next, or undefined when empty. */
  peek(): FrontierEntry | undefined {
    return this.entries[0];
  }

  /** Removes and returns the head. */
  pop(): FrontierEntry | undefined {
    return this.entries.shift();
  }

  /** Removes the entry of `stateId` (wherever it is). Returns it, or undefined. */
  remove(stateId: string): FrontierEntry | undefined {
    const i = this.entries.findIndex((e) => e.stateId === stateId);
    return i < 0 ? undefined : this.entries.splice(i, 1)[0];
  }

  /** The entries in explore order (copies). */
  list(): FrontierEntry[] {
    return this.entries.map(copyEntry);
  }

  /**
   * Queues a state, scoring it now. Its route template counts as seen from this push on (novelty is
   * earned once per template). A state already queued is left as it is. Returns its entry.
   */
  push(stateId: string, depth: number, route: string): FrontierEntry {
    const known = this.entries.find((e) => e.stateId === stateId);
    if (known) return copyEntry(known);
    const novel = !this.seen.has(route);
    if (novel) {
      this.seen.add(route);
      this.seenOrder.push(route);
    }
    const w = this.weights;
    const ctx = { stateId, route, depth };
    const parts = {
      user: userPart(this.rules, route, this.featureOf?.(ctx) ?? null),
      goal: w.goal * this.goal(ctx),
      novelty: novel ? w.novelty : 0,
      depthPenalty: w.depthPenalty * depth,
    };
    const priority = finitePriority(stateId, parts);
    const entry: FrontierEntry = { stateId, priority, seq: this.nextSeq++, depth, parts };
    this.insert(entry);
    return copyEntry(entry);
  }

  /** Sets an entry's depth (and so its depthPenalty and priority) and moves it; its seq stays. No-op for an unknown state. */
  rekey(stateId: string, depth: number): void {
    const known = this.entries.find((x) => x.stateId === stateId);
    if (!known) return;
    // Scored before anything moves: a refused priority leaves the frontier as it was.
    const parts = { ...known.parts, depthPenalty: this.weights.depthPenalty * depth };
    const priority = finitePriority(stateId, parts);
    const e = this.remove(stateId)!;
    Object.assign(e, { depth, parts, priority });
    this.insert(e);
  }

  /** Recomputes every entry's parts with `fn` (given a copy of the entry), then re-sorts. seq never changes. */
  rescore(fn: (e: FrontierEntry) => FrontierEntry['parts']): void {
    this.entries = this.entries.map((e) => {
      const parts = { ...fn(copyEntry(e)) };
      return { ...e, parts, priority: finitePriority(e.stateId, parts) };
    }).sort(compare);
  }

  /**
   * Keeps `stateId` at the head when its exploration was cut short: entries it queued that outrank
   * it would otherwise run first after a resume, and the resumed order would differ from an
   * uninterrupted one. Its priority is raised to the frontier's highest (parts are left as scored);
   * every entry that ties has a higher seq, so it sorts first. No-op when it is the head already.
   */
  keepAtHead(stateId: string): void {
    if (this.entries[0]?.stateId === stateId) return;
    const e = this.remove(stateId);
    if (!e) return;
    // A loop, not Math.max(...spread): a spread of a very large frontier overflows the call stack.
    for (const x of this.entries) if (x.priority > e.priority) e.priority = x.priority;
    this.insert(e);
  }

  toJSON(): FrontierJSON {
    return { entries: this.entries.map(copyEntry), nextSeq: this.nextSeq, seenRouteTemplates: [...this.seenOrder] };
  }

  /** Restores a frontier from a checkpoint. Entries are re-sorted, so a hand-edited order cannot change what runs next. */
  static fromJSON(json: FrontierJSON, opts: FrontierOptions): Frontier {
    const f = new Frontier(opts);
    // One sort (seq is unique, so the order is total), and loops rather than Math.max(...spread),
    // which overflows the call stack on a very large frontier.
    f.entries = json.entries.map(copyEntry).sort(compare);
    f.nextSeq = json.nextSeq;
    for (const e of f.entries) if (e.seq + 1 > f.nextSeq) f.nextSeq = e.seq + 1;
    for (const r of json.seenRouteTemplates) {
      if (f.seen.has(r)) continue;
      f.seen.add(r);
      f.seenOrder.push(r);
    }
    return f;
  }

  /** Binary-search insertion after every entry that explores before it. */
  private insert(e: FrontierEntry): void {
    let lo = 0;
    let hi = this.entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (before(this.entries[mid], e)) lo = mid + 1;
      else hi = mid;
    }
    this.entries.splice(lo, 0, e);
  }
}

/** Sort comparator for the explore order (total: seq is unique). */
function compare(a: FrontierEntry, b: FrontierEntry): number {
  return before(a, b) ? -1 : before(b, a) ? 1 : 0;
}

/** priorityOf(parts), refused when not finite: a NaN breaks the order (every comparison is false) and an infinity can never be outranked. */
function finitePriority(stateId: string, parts: FrontierEntry['parts']): number {
  const p = priorityOf(parts);
  if (!Number.isFinite(p)) throw new RangeError(`frontier: state ${stateId} scored a non-finite priority (${JSON.stringify(parts)})`);
  return p;
}

function copyEntry(e: FrontierEntry): FrontierEntry {
  return { stateId: e.stateId, priority: e.priority, seq: e.seq, depth: e.depth, parts: { ...e.parts } };
}

// ---------- checkpoint version ----------

export const CHECKPOINT_VERSION = 2;
export const CHECKPOINT_V1_MESSAGE = 'checkpoint v1 is not resumable; re-crawl';

/**
 * A crawl-mode choice the user must fix: `--mode full` without `--session-limit`, a checkpoint resumed
 * in another mode, totals or a chunk cap outside full mode. Raised before the crawl lock is taken;
 * the CLI exits 2 (code 'invalid-config').
 */
export class CrawlModeError extends ConfigError {}

/**
 * Throws CrawlModeError when the checkpoint was written in another mode than `mode` (a checkpoint
 * without one is bounded), or with --flows-first (a non-null phase) when `flowsFirst` is false, or
 * without it when it is true.
 */
export function assertCheckpointMode(cp: Pick<CheckpointV2, 'mode'>, mode: CrawlMode, file: string, flowsFirst = false): void {
  const was = (cp as { mode?: unknown }).mode ?? 'bounded';
  if (was !== mode) throw new CrawlModeError(`checkpoint mode ${String(was)} does not match --mode ${mode} (${file})`);
  const phase = (cp as { phase?: unknown }).phase ?? null;
  if (flowsFirst && phase === null) throw new CrawlModeError(`checkpoint was crawled without --flows-first; resume it without --flows-first (${file})`);
  if (!flowsFirst && phase !== null) throw new CrawlModeError(`checkpoint was crawled with --flows-first (phase ${String(phase)}); resume it with --flows-first (${file})`);
}

/**
 * Throws ConfigError unless `cp` (a parsed checkpoint.json) is a CheckpointV2 with a frontier. A
 * checkpoint without checkpointVersion is v1 ({ graph, queue, sigParts }): not resumable, since it
 * has no frontier, seq or seen routes to continue the same order from.
 */
export function assertResumableCheckpoint(cp: unknown, file: string): asserts cp is CheckpointV2 {
  const o = (typeof cp === 'object' && cp !== null ? cp : {}) as Record<string, unknown>;
  if (!('checkpointVersion' in o)) throw new ConfigError(`${CHECKPOINT_V1_MESSAGE} (${file})`);
  if (o.checkpointVersion !== CHECKPOINT_VERSION) {
    throw new ConfigError(`checkpoint version ${JSON.stringify(o.checkpointVersion)} is not supported (this Ariadne resumes version ${CHECKPOINT_VERSION}): ${file}`);
  }
  const fr = o.frontier as Partial<FrontierJSON> | undefined;
  if (!fr || !Array.isArray(fr.entries) || typeof fr.nextSeq !== 'number' || !Array.isArray(fr.seenRouteTemplates)) {
    throw new ConfigError(`${file} is a damaged checkpoint: frontier.entries, frontier.nextSeq and frontier.seenRouteTemplates are required`);
  }
}
