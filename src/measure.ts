// Measure: per-screen and per-flow complexity from a snapshot graph (plus an optional contrast
// report). Definitions and the score formula: docs/measures.md. Keep the two in sync.
import {
  FLOW_MEASURE_KEYS, SCREEN_MEASURE_KEYS,
  type FlowMeasureKey, type FlowSpec, type MeasureConfig, type ScreenMeasureKey, type StateMatch, type TypicalConfig,
} from './config.ts';
import type { Control, Edge, Graph, State } from './model.ts';
import type { ContrastReport } from './contrast.ts';

export const MEASURES_VERSION = 2;

/** Roles of form fields (things a user fills or sets). */
export const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton']);
/** Fields that need typing. */
export const TEXT_ENTRY_ROLES = new Set(['textbox', 'searchbox', 'spinbutton']);

export interface ScoreTerm {
  measure: ScreenMeasureKey;
  value: number;
  weight: number;
  scale: number;
  /** value / (value + scale), 0..1. */
  normalized: number;
  /** Points this measure adds to the 0-100 score. */
  points: number;
}

export interface ScreenMeasures {
  stateId: string;
  route: string;
  title: string;
  dialogs: string[];
  /** Non-hidden interactive controls (above the fold + folded). */
  controls: number;
  /** Controls in the first viewport. */
  controlsAboveFold: number;
  /** Rendered but hidden controls (collapsed sections, closed menus). Not scored. */
  controlsHidden: number;
  /** Words of visible text; estimated from textLength (÷6) for older snapshots. */
  words: number;
  wordsEstimated: boolean;
  /** Distinct sections, or null for snapshots taken before sections were collected. */
  sections: number | null;
  fields: number;
  requiredFields: number;
  optionalFields: number;
  /** Nesting depth from the entry (start) state: BFS clicks. */
  depth: number;
  /** Open modal dialogs on this state plus distinct modal states one action away. */
  modals: number;
  modalsOpen: number;
  modalsReachable: number;
  /** Non-hidden controls that leave the app (off-origin links, outbound auth). */
  linksOut: number;
  /** Failing elements per theme, or null when the theme was not audited for this state. */
  contrast: Record<string, number | null>;
  /** Sum over audited themes, or null when no theme was audited. */
  contrastFailures: number | null;
  score: number;
  terms: ScoreTerm[];
  heavy: boolean;
  heavyReasons: string[];
  deadEnd: boolean;
}

export interface FlowStep {
  from: string;
  to: string | null;
  label: string;
  type: Edge['action']['type'];
  /** False for the final mapped-but-never-pressed action and for edges inferred from links. */
  activated: boolean;
}

export interface FlowMeasures {
  name: string;
  description: string | null;
  found: boolean;
  /** Why the flow was not found. */
  reason: string | null;
  path: FlowStep[];
  states: string[];
  steps: number;
  clicks: number;
  /** Typing actions on the path plus required text fields on the path's screens. */
  typingFields: number;
  /** Distinct routes visited (a modal on the same route is not a new screen). */
  screens: number;
  /** Onward options off the path, summed over the path's states. */
  branches: number;
  /** Dead-end states on the path or one step off it. */
  deadEnds: number;
  deadEndStates: string[];
  long: boolean;
  longReasons: string[];
  /** 'shortest' = fewest steps the graph allows; 'typical' = cheapest by measure.typical costs. */
  variant: 'shortest' | 'typical';
  /** Typical-path cost (steps weighted by placement). Equals steps for the shortest variant's own count. */
  cost: number;
  /** The highest-scoring screen on the path. */
  heaviest: { stateId: string; route: string; title: string; score: number } | null;
  epic: string | null;
  observedMedianSteps: number | null;
  /** The typical path, on the shortest-variant entry only. */
  typical?: FlowMeasures;
}

export interface MeasuresReport {
  measuresVersion: number;
  snapshotId: string;
  target: string;
  role: string;
  viewport: string;
  contrastThemes: string[];
  config: MeasureConfig;
  screens: ScreenMeasures[];
  flows: FlowMeasures[];
  deadEnds: string[];
}

// ---------- helpers ----------

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function stateMatches(s: State, m: StateMatch): boolean {
  const re = (p: string) => new RegExp(p, 'i');
  if (m.id && s.id !== m.id) return false;
  if (m.route && !re(m.route).test(s.route)) return false;
  if (m.title && !re(m.title).test(s.title)) return false;
  if (m.heading && !s.headings.some((h) => re(m.heading!).test(h))) return false;
  if (m.dialog !== undefined) {
    if (m.dialog === '') return s.dialogs.length === 0;
    if (!s.dialogs.some((d) => re(m.dialog!).test(d))) return false;
  }
  return true;
}

/** Outgoing edges that lead to another known state (performed, or inferred from a link). */
function forwardEdges(g: Graph): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>();
  for (const e of g.edges) {
    if (!e.to || e.to === e.from) continue;
    const list = out.get(e.from) ?? [];
    list.push(e);
    out.set(e.from, list);
  }
  return out;
}

/**
 * A dead end: an explored state with no way onward except browser Back. Any edge that leaves the
 * state counts as a way onward, including ones mapped but never pressed (a submit, an outbound
 * link): the real user can take them. States cut off by the depth cap, or never explored, are not
 * judged.
 */
export function deadEnds(g: Graph): Set<string> {
  const onward = new Set(g.edges.filter((e) => e.to !== e.from).map((e) => e.from));
  const maxDepth = g.snapshot.budget.maxDepth ?? Infinity;
  const out = new Set<string>();
  for (const s of g.states) {
    if (!s.explored || s.depth >= maxDepth) continue;
    if (!onward.has(s.id)) out.add(s.id);
  }
  return out;
}

function isField(c: Control): boolean {
  return FIELD_ROLES.has(c.role) && c.visibility !== 'hidden';
}

// ---------- screens ----------

export function scoreTerms(values: Partial<Record<ScreenMeasureKey, number | null>>, cfg: MeasureConfig): { score: number; terms: ScoreTerm[] } {
  const present = SCREEN_MEASURE_KEYS.filter((k) => values[k] !== null && values[k] !== undefined && cfg.weights[k] > 0);
  const totalWeight = present.reduce((n, k) => n + cfg.weights[k], 0);
  const terms = present.map((k) => {
    const value = values[k] as number;
    const scale = cfg.scales[k];
    const normalized = value <= 0 ? 0 : value / (value + scale);
    return { measure: k, value, weight: cfg.weights[k], scale, normalized, points: totalWeight ? (100 * cfg.weights[k] * normalized) / totalWeight : 0 };
  });
  const score = terms.reduce((n, t) => n + t.points, 0);
  return { score: Math.round(score * 10) / 10, terms: terms.sort((a, b) => b.points - a.points) };
}

export function measureScreens(g: Graph, cfg: MeasureConfig, contrast?: ContrastReport | null, allowedOrigins: string[] = []): ScreenMeasures[] {
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const origins = new Set([originOf(g.snapshot.startUrl), ...allowedOrigins.map(originOf)].filter(Boolean));
  const dead = deadEnds(g);
  const themes = contrast?.themes ?? [];
  return g.states.map((s) => {
    const shown = s.controls.filter((c) => c.visibility !== 'hidden');
    const fields = s.controls.filter(isField);
    const required = fields.filter((c) => c.required).length;
    const modalTargets = new Set<string>();
    for (const e of g.edges) {
      if (e.from !== s.id || !e.to || e.to === s.id) continue;
      const t = byId.get(e.to);
      if (t && t.dialogs.length > s.dialogs.length) modalTargets.add(t.id);
    }
    const linksOut = shown.filter((c) => c.risk === 'outbound' || (c.href && /^https?:/.test(c.href) && !origins.has(originOf(c.href)))).length;
    const perTheme: Record<string, number | null> = {};
    for (const t of themes) {
      const r = contrast?.states[s.id]?.[t];
      perTheme[t] = r && r.status === 'ok' ? r.failures : null;
    }
    const audited = Object.values(perTheme).filter((v): v is number => v !== null);
    const contrastFailures = audited.length ? audited.reduce((a, b) => a + b, 0) : null;
    const words = s.wordCount ?? Math.round(s.textLength / 6);
    const values: Record<ScreenMeasureKey, number | null> = {
      controls: shown.length,
      controlsAboveFold: shown.filter((c) => c.visibility === 'visible').length,
      words,
      sections: s.sectionCount ?? null,
      fields: fields.length,
      requiredFields: required,
      depth: s.depth,
      modals: s.dialogs.length + modalTargets.size,
      linksOut,
      contrastFailures,
    };
    const { score, terms } = scoreTerms(values, cfg);
    const heavyReasons: string[] = [];
    const th = cfg.thresholds.screen;
    if (score >= th.score) heavyReasons.push(`score ${score} >= ${th.score}`);
    for (const k of SCREEN_MEASURE_KEYS) {
      const limit = th[k];
      const v = values[k];
      if (limit !== undefined && v !== null && v >= limit) heavyReasons.push(`${k} ${v} >= ${limit}`);
    }
    return {
      stateId: s.id,
      route: s.route,
      title: s.title,
      dialogs: s.dialogs,
      controls: values.controls!,
      controlsAboveFold: values.controlsAboveFold!,
      controlsHidden: s.controls.length - shown.length,
      words,
      wordsEstimated: s.wordCount === undefined,
      sections: values.sections,
      fields: fields.length,
      requiredFields: required,
      optionalFields: fields.length - required,
      depth: s.depth,
      modals: values.modals!,
      modalsOpen: s.dialogs.length,
      modalsReachable: modalTargets.size,
      linksOut,
      contrast: perTheme,
      contrastFailures,
      score,
      terms,
      heavy: heavyReasons.length > 0,
      heavyReasons,
      deadEnd: dead.has(s.id),
    };
  });
}

// ---------- flows ----------

export type EdgeCost = (e: Edge) => number;

/**
 * Cheapest path from `from` to any state matching `goal`. Without `cost` every edge costs 1 (fewest
 * steps). Dijkstra with a stable tie-break: on equal cost the earlier-discovered edge wins, so
 * results do not depend on map iteration quirks.
 */
function shortestPath(g: Graph, fwd: Map<string, Edge[]>, from: string, goal: (s: State) => boolean, cost: EdgeCost = () => 1): Edge[] | null {
  const byId = new Map(g.states.map((s) => [s.id, s]));
  if (goal(byId.get(from)!)) return [];
  const dist = new Map<string, number>([[from, 0]]);
  const prev = new Map<string, Edge>();
  const done = new Set<string>();
  const order = new Map<string, number>([[from, 0]]);
  let seq = 1;
  for (;;) {
    let cur: string | null = null;
    for (const [id, d] of dist) {
      if (done.has(id)) continue;
      if (cur === null || d < dist.get(cur)! - 1e-9 || (Math.abs(d - dist.get(cur)!) <= 1e-9 && order.get(id)! < order.get(cur)!)) cur = id;
    }
    if (cur === null) return null;
    done.add(cur);
    if (cur !== from && goal(byId.get(cur)!)) {
      const path: Edge[] = [];
      let at = cur;
      while (at !== from) {
        const pe = prev.get(at)!;
        path.unshift(pe);
        at = pe.from;
      }
      return path;
    }
    for (const e of fwd.get(cur) ?? []) {
      const to = e.to!;
      if (done.has(to) || !byId.has(to)) continue;
      const nd = dist.get(cur)! + cost(e);
      if (!dist.has(to) || nd < dist.get(to)! - 1e-9) {
        dist.set(to, nd);
        prev.set(to, e);
        if (!order.has(to)) order.set(to, seq++);
      }
    }
  }
}

/** Edge cost for the typical path: step cost + where the control sits + label preference. */
export function typicalCost(g: Graph, t: TypicalConfig): EdgeCost {
  const controls = new Map<string, Control>();
  for (const s of g.states) for (const c of s.controls) controls.set(`${s.id}|${c.key}`, c);
  const labels = t.labelCosts.map((l) => ({ re: new RegExp(l.match, 'i'), cost: l.cost }));
  return (e) => {
    const c = e.action.controlKey ? controls.get(`${e.from}|${e.action.controlKey}`) : undefined;
    const vis = c ? t.visibilityCost[c.visibility] : 0;
    const lab = labels.find((l) => l.re.test(e.label))?.cost ?? 0;
    return t.stepCost + vis + lab;
  };
}

function findPath(g: Graph, spec: FlowSpec, fwd: Map<string, Edge[]>, cost?: EdgeCost, via = spec.via): { start: string; path: Edge[] } | { error: string } {
  const startState = spec.start ? g.states.find((s) => stateMatches(s, spec.start!)) : g.states.find((s) => s.depth === 0);
  if (!startState) return { error: 'no state matches start' };
  let cur = startState.id;
  const path: Edge[] = [];
  if (spec.steps) {
    for (const [i, p] of spec.steps.entries()) {
      const re = new RegExp(p, 'i');
      const e = (fwd.get(cur) ?? []).find((x) => re.test(x.label));
      if (!e) return { error: `step ${i + 1} /${p}/ not found from state ${cur}` };
      path.push(e);
      cur = e.to!;
    }
    return { start: startState.id, path };
  }
  const legs = [...(via ?? []), spec.goal!];
  for (const [i, m] of legs.entries()) {
    const leg = shortestPath(g, fwd, cur, (s) => stateMatches(s, m), cost);
    if (!leg) return { error: i < legs.length - 1 ? `via ${i + 1} not reachable` : 'goal not reachable' };
    path.push(...leg);
    if (leg.length) cur = leg[leg.length - 1].to!;
  }
  return { start: startState.id, path };
}

export interface FlowOptions {
  variant?: 'shortest' | 'typical';
  dead?: Set<string>;
  /** Screen scores by state id, for `heaviest`. */
  scores?: Map<string, number>;
}

export function measureFlow(g: Graph, spec: FlowSpec, cfg: MeasureConfig, opts: FlowOptions | Set<string> = {}): FlowMeasures {
  const o: FlowOptions = opts instanceof Set ? { dead: opts } : opts;
  const variant = o.variant ?? 'shortest';
  const dead = o.dead ?? deadEnds(g);
  const fwd = forwardEdges(g);
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const base: FlowMeasures = {
    name: spec.name, description: spec.description ?? null, found: false, reason: null, path: [], states: [],
    steps: 0, clicks: 0, typingFields: 0, screens: 0, branches: 0, deadEnds: 0, deadEndStates: [], long: false, longReasons: [],
    variant, cost: 0, heaviest: null, epic: spec.epic ?? null, observedMedianSteps: spec.observedMedianSteps ?? null,
  };
  const cost = variant === 'typical' ? typicalCost(g, cfg.typical) : undefined;
  const via = variant === 'typical' && spec.typicalVia ? [...(spec.via ?? []), ...spec.typicalVia] : spec.via;
  const r = findPath(g, spec, fwd, cost, via);
  if ('error' in r) return { ...base, reason: r.error };
  const states = [r.start, ...r.path.map((e) => e.to!)];
  const steps: FlowStep[] = r.path.map((e) => ({ from: e.from, to: e.to, label: e.label, type: e.action.type, activated: e.activated }));
  const last = states[states.length - 1];
  let finEdge: Edge | null = null;
  if (spec.finalAction) {
    const re = new RegExp(spec.finalAction, 'i');
    const fin = g.edges.find((e) => e.from === last && re.test(e.label));
    finEdge = fin ?? null;
    if (!fin) return { ...base, reason: `final action /${spec.finalAction}/ not found on state ${last}`, states, path: steps };
    steps.push({ from: fin.from, to: fin.to, label: fin.label, type: fin.action.type, activated: fin.activated });
  }
  // Typing: typed actions on the path, plus required text fields the path leaves empty on states
  // where it uses a form (types there, or its step out is a form submit). A required field in some
  // other form on the page (a newsletter box) is not in the way, so it does not count.
  const typedKeys = new Set(r.path.filter((e) => e.action.type === 'type').map((e) => `${e.from}|${e.action.controlKey}`));
  const outOf = new Map<string, Edge>();
  r.path.forEach((e) => { if (!outOf.has(e.from)) outOf.set(e.from, e); });
  if (finEdge) outOf.set(last, finEdge);
  const usesForm = (id: string) =>
    r.path.some((e) => e.from === id && e.action.type === 'type') || outOf.get(id)?.risk === 'form-submit';
  let mustType = 0;
  for (const id of new Set(states)) {
    if (!usesForm(id)) continue;
    for (const c of byId.get(id)!.controls) {
      if (c.required && TEXT_ENTRY_ROLES.has(c.role) && c.visibility !== 'hidden' && !typedKeys.has(`${id}|${c.key}`)) mustType++;
    }
  }
  const onPath = new Set(states);
  let branches = 0;
  const offPathDead = new Set<string>();
  states.forEach((id, i) => {
    const next = states[i + 1];
    const targets = new Set((fwd.get(id) ?? []).map((e) => e.to!).filter((t) => t !== next && t !== id));
    if (i < states.length - 1 || spec.finalAction) branches += targets.size;
    for (const t of targets) if (dead.has(t) && !onPath.has(t)) offPathDead.add(t);
  });
  const deadEndStates = [...states.filter((s) => dead.has(s) && s !== last), ...offPathDead];
  const m: Record<FlowMeasureKey, number> = {
    steps: steps.length,
    clicks: steps.filter((s) => s.type === 'click').length,
    typingFields: typedKeys.size + mustType,
    screens: new Set(states.map((id) => byId.get(id)!.route)).size,
    branches,
    deadEnds: deadEndStates.length,
  };
  const longReasons: string[] = [];
  for (const k of FLOW_MEASURE_KEYS) {
    const limit = cfg.thresholds.flow[k];
    if (limit !== undefined && m[k] >= limit) longReasons.push(`${k} ${m[k]} >= ${limit}`);
  }
  const edgeCost = cost ?? (() => 1);
  const pathCost = Math.round((r.path.reduce((n, e) => n + edgeCost(e), 0) + (finEdge ? edgeCost(finEdge) : 0)) * 10) / 10;
  let heaviest: FlowMeasures['heaviest'] = null;
  if (o.scores) {
    for (const id of new Set(states)) {
      const sc = o.scores.get(id);
      if (sc === undefined) continue;
      if (!heaviest || sc > heaviest.score) {
        const st = byId.get(id)!;
        heaviest = { stateId: id, route: st.route, title: st.title, score: sc };
      }
    }
  }
  return { ...base, found: true, path: steps, states, ...m, deadEndStates, long: longReasons.length > 0, longReasons, cost: pathCost, heaviest };
}

export function measure(g: Graph, cfg: MeasureConfig, contrast?: ContrastReport | null, allowedOrigins: string[] = []): MeasuresReport {
  if (contrast && contrast.snapshotId !== g.snapshot.id) {
    throw new Error(`contrast report is for ${contrast.snapshotId}, not ${g.snapshot.id}`);
  }
  const dead = deadEnds(g);
  const screens = measureScreens(g, cfg, contrast, allowedOrigins);
  const scores = new Map(screens.map((x) => [x.stateId, x.score]));
  return {
    measuresVersion: MEASURES_VERSION,
    snapshotId: g.snapshot.id,
    target: g.snapshot.target,
    role: g.snapshot.role,
    viewport: g.snapshot.viewport.name,
    contrastThemes: contrast?.themes ?? [],
    config: cfg,
    screens,
    flows: cfg.flows.map((f) => ({
      ...measureFlow(g, f, cfg, { dead, scores }),
      typical: measureFlow(g, f, cfg, { dead, scores, variant: 'typical' }),
    })),
    deadEnds: [...dead],
  };
}
