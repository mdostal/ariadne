// Digest (`ariadne digest`, PANT-1388): per-screen and per-flow complexity from a snapshot graph
// (plus an optional contrast report), as one weighted 0-100 score per screen. Definitions and the
// score formula: docs/measures.md. Keep the two in sync.
//
// Not `ariadne measure` (src/measure/): that one writes raw leaves to scores.json and is scored at
// read time. This module reuses its two graph rules, so the two never disagree on what was explored
// (stateCoverage) or on which edges a user can follow (isTraversable).
import {
  FLOW_MEASURE_KEYS, RESULT_MEASURE_KEYS, SCREEN_MEASURE_KEYS,
  type FlowMeasureKey, type FlowSpec, type DigestConfig, type ScreenMeasureKey, type StateMatch,
} from './config.ts';
import { outcomeFor, RESULT_TIMEOUT_MS, resultGoalOf, type ResultOutcome, type ResultsFile, type ResultSignal, type ResultStatus } from './result-goal.ts';
import type { Control, Edge, Graph, State } from './model.ts';
import type { ContrastReport } from './contrast.ts';
import { stateCoverage } from './measure/coverage.ts';
import { isTraversable } from './measure/graph.ts';
import { edgesNotRecorded } from './measure/leaves/connectivity.ts';
import { colourShareOf, primaryActionsOf, progressIndicatorOf, type ColourShare, type PrimaryActions, type ProgressKind } from './ui-laws.ts';

export const MEASURES_VERSION = 1;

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
  /** Visible buttons and links whose whole label is generic (docs/measures.md "Generic CTA labels"). Not scored. */
  genericCtas: number;
  genericCtaFlags: GenericCtaFlag[];
  score: number;
  terms: ScoreTerm[];
  heavy: boolean;
  heavyReasons: string[];
  deadEnd: boolean;
  /**
   * Why the state's missing edges are no evidence of a dead end (edgesNotRecorded in
   * src/measure/leaves/connectivity.ts), or null. A state with lost edges is never a dead end.
   */
  edgesNotRecorded: string | null;
  /** The UI-law measures of the screen (docs/measures.md "UI laws"). Reported, not scored. */
  uiLaws: ScreenUiLaws;
}

/** Per theme of the contrast report; a theme is null when the pass has no UI-law sample of the state in it. */
export interface ScreenUiLaws {
  /** Von Restorff: primary-styled actions in the first viewport, and how far the top one stands out. */
  primaryActions: Record<string, PrimaryActions | null>;
  /** 60-30-10: the top three colours of the first viewport and the accent share. */
  colourShare: Record<string, ColourShare | null>;
  /** e.g. `primary-actions light 3 > 1`, `accent dark 22% > 15%`. Empty when nothing is flagged. */
  flags: string[];
}

/** Zeigarnik: does each step of a long flow show the user's progress? */
export interface FlowProgress {
  /** True when the flow has more steps than measure.laws.progressMinSteps. */
  required: boolean;
  minSteps: number;
  /** The screens checked: the path's states after the start (the start alone for a flow of no steps). */
  checked: string[];
  /** Per checked state: how it shows progress, null for not at all, 'unknown' when its snapshot did not record it. */
  indicators: Record<string, ProgressKind | null | 'unknown'>;
  /** Checked states with no indicator, and those whose snapshot predates the check. */
  missing: string[];
  unknown: string[];
  /** Required and at least one checked state has no indicator. */
  flagged: boolean;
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
  /** 'route-only' for a flow without a result goal; else the result probe's status (docs/measures.md "Result goals"). */
  resultStatus: ResultStatus;
  /** The result probe's outcome, for a flow with a result goal; null for a route-only flow. */
  result: FlowResult | null;
  /** Progress indicators on the flow's steps (docs/measures.md "UI laws"); null when the flow's path was not found. */
  progress: FlowProgress | null;
}

/** What the digest reports of a result goal (from results.json, src/result-goal.ts). */
export interface FlowResult {
  status: Exclude<ResultStatus, 'route-only'>;
  signal: ResultSignal | null;
  detail: string | null;
  reason: string | null;
  /** The control pressed, or null (none, or it was not pressed). */
  pressed: string | null;
  /** Press to result, ms (reached only). */
  resultMs: number | null;
  /** Flow start to result, ms, without Ariadne's polite pauses (reached only). */
  timeToResultMs: number | null;
  timeoutMs: number;
  blockedRequests: string[];
}

/** One button or link with a generic label (PANT-3228). */
export interface GenericCtaFlag {
  /** The label as the screen shows it. */
  label: string;
  role: string;
  /** The control's key (role|name|nth) and its CSS path. */
  key: string;
  selector: string;
  /** Styled as the main action (filled, or a primary/cta class); null in snapshots taken before the collector reported it. */
  primary: boolean | null;
  suggestion: string;
}

/** Run totals of the generic CTA measure, for the scorecard. */
export interface GenericCtaTotals {
  /** Flags summed over screens (a control on several states counts once per state). */
  total: number;
  /** Of those, the ones that look primary. */
  primary: number;
  /** Screens with at least one flag. */
  screens: number;
  /** Flags per normalized label, most first. */
  byLabel: Record<string, number>;
}

export interface MeasuresReport {
  measuresVersion: number;
  snapshotId: string;
  target: string;
  role: string;
  viewport: string;
  contrastThemes: string[];
  config: DigestConfig;
  screens: ScreenMeasures[];
  flows: FlowMeasures[];
  deadEnds: string[];
  genericCtas: GenericCtaTotals;
  /** Complete states with no edge of any kind whose edges were lost, not missing (lostEdges). */
  edgesNotRecorded: string[];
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

/** Outgoing traversable edges that lead to another known state (performed, or inferred from a link). */
function forwardEdges(g: Graph): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>();
  for (const e of g.edges) {
    if (!isTraversable(e) || e.to === e.from) continue;
    const list = out.get(e.from) ?? [];
    list.push(e);
    out.set(e.from, list);
  }
  return out;
}

/**
 * Complete states with no edge of any kind whose edges were lost rather than missing (PANT-4394):
 * the crawl logged unreachable states (t-034), or the state links to other pages of the app. State
 * id -> the reason (REACH_FAILED_NOTE or EDGES_LOST_NOTE). The same rule as the measure's
 * (edgesNotRecorded in src/measure/leaves/connectivity.ts).
 */
export function lostEdges(g: Graph): Map<string, string> {
  const recorded = new Map<string, number>();
  for (const e of g.edges) recorded.set(e.from, (recorded.get(e.from) ?? 0) + 1);
  const reachFailures = (g.snapshot.stats?.unreachableStates ?? 0) > 0;
  const out = new Map<string, string>();
  for (const s of g.states) {
    if (stateCoverage(s) !== 'complete') continue;
    const why = edgesNotRecorded(s, recorded.get(s.id) ?? 0, reachFailures);
    if (why !== null) out.set(s.id, why);
  }
  return out;
}

/**
 * A dead end: an explored state with no way onward except browser Back. Any edge that leaves the
 * state counts as a way onward, including ones mapped but never pressed (a submit, an outbound
 * link): the real user can take them. Only a state whose coverage is complete is judged: one never
 * explored, cut off by the depth cap (State.depthCapped) or with capped actions may have ways
 * onward the crawl did not try. Nor is one whose edges were not recorded (lostEdges): `lost` is
 * lostEdges(g), passed in when the caller already has it.
 */
export function deadEnds(g: Graph, lost = lostEdges(g)): Set<string> {
  const onward = new Set(g.edges.filter((e) => e.to !== e.from).map((e) => e.from));
  const out = new Set<string>();
  for (const s of g.states) {
    if (stateCoverage(s) !== 'complete' || lost.has(s.id)) continue;
    if (!onward.has(s.id)) out.add(s.id);
  }
  return out;
}

function isField(c: Control): boolean {
  return FIELD_ROLES.has(c.role) && c.visibility !== 'hidden';
}

// ---------- generic CTA labels (PANT-3228) ----------

export const GENERIC_CTA_SUGGESTION = "Name the outcome, for example 'Create your free account'.";
const CTA_ROLES = new Set(['button', 'link']);
const CTA_TAGS = new Set(['button', 'a']);

/** A label as the generic list compares it: lower case, spaces collapsed, trailing punctuation and arrows dropped. */
export function normalizeCtaLabel(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s\p{P}\p{S}]+$/u, '').trim();
}

/** The configured generic labels, normalized: labels plus add, minus drop. */
export function genericCtaLabels(cfg: DigestConfig): Set<string> {
  const g = cfg.genericCtas ?? { labels: [], add: [], drop: [] };
  const drop = new Set(g.drop.map(normalizeCtaLabel));
  return new Set([...g.labels, ...g.add].map(normalizeCtaLabel).filter((l) => l && !drop.has(l)));
}

/**
 * A control a person cannot see though the collector did not call it hidden: a box of 1px or less
 * (the visually-hidden pattern), or one wholly off the page (left of it, above it, or right of the
 * viewport, as a skip link parked at -9999px or a carousel slide out of view).
 */
export function isOffscreen(c: Control, viewportWidth: number): boolean {
  const b = c.box;
  if (b.width <= 1 || b.height <= 1) return true;
  return b.x + b.width <= 0 || b.y + b.height <= 0 || (viewportWidth > 0 && b.x >= viewportWidth);
}

/** The visible buttons and links on a state whose whole label is on the generic list. */
export function genericCtaFlags(s: State, labels: Set<string>, viewportWidth: number): GenericCtaFlag[] {
  const out: GenericCtaFlag[] = [];
  for (const c of s.controls) {
    if (!CTA_ROLES.has(c.role) && !CTA_TAGS.has(c.tag)) continue;
    if (c.visibility === 'hidden' || isOffscreen(c, viewportWidth)) continue;
    if (!labels.has(normalizeCtaLabel(c.name))) continue;
    out.push({
      label: c.name, role: c.role, key: c.key, selector: c.selector.css,
      primary: typeof c.primary === 'boolean' ? c.primary : null, suggestion: GENERIC_CTA_SUGGESTION,
    });
  }
  return out;
}

export function genericCtaTotals(screens: ScreenMeasures[]): GenericCtaTotals {
  const byLabel = new Map<string, number>();
  let total = 0, primary = 0, withFlags = 0;
  for (const s of screens) {
    if (s.genericCtaFlags.length) withFlags++;
    for (const f of s.genericCtaFlags) {
      total++;
      if (f.primary) primary++;
      const l = normalizeCtaLabel(f.label);
      byLabel.set(l, (byLabel.get(l) ?? 0) + 1);
    }
  }
  const sorted = [...byLabel].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { total, primary, screens: withFlags, byLabel: Object.fromEntries(sorted) };
}

// ---------- screens ----------

export function scoreTerms(values: Partial<Record<ScreenMeasureKey, number | null>>, cfg: DigestConfig): { score: number; terms: ScoreTerm[] } {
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

/** Why a screen counts as heavy: its score or one of its measures is at or over a threshold. */
export function heavyFor(values: Partial<Record<ScreenMeasureKey, number | null>>, score: number, cfg: DigestConfig): string[] {
  const th = cfg.thresholds.screen;
  const reasons = score >= th.score ? [`score ${score} >= ${th.score}`] : [];
  for (const k of SCREEN_MEASURE_KEYS) {
    const limit = th[k];
    const v = values[k];
    if (limit !== undefined && v !== null && v !== undefined && v >= limit) reasons.push(`${k} ${v} >= ${limit}`);
  }
  return reasons;
}

export function measureScreens(g: Graph, cfg: DigestConfig, contrast?: ContrastReport | null, allowedOrigins: string[] = []): ScreenMeasures[] {
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const origins = new Set([originOf(g.snapshot.startUrl), ...allowedOrigins.map(originOf)].filter(Boolean));
  const lost = lostEdges(g);
  const dead = deadEnds(g, lost);
  const themes = contrast?.themes ?? [];
  const ctaLabels = genericCtaLabels(cfg);
  const vw = g.snapshot.viewport?.width ?? 0;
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
    const uiLaws: ScreenUiLaws = { primaryActions: {}, colourShare: {}, flags: [] };
    for (const t of themes) {
      const r = contrast?.states[s.id]?.[t];
      const sample = r && r.status === 'ok' ? r.uiLaws ?? null : null;
      const pa = sample ? primaryActionsOf(sample, cfg.laws) : null;
      const cs = sample ? colourShareOf(sample, cfg.laws) : null;
      uiLaws.primaryActions[t] = pa;
      uiLaws.colourShare[t] = cs;
      if (pa && pa.count > cfg.laws.primaryActionsTarget) uiLaws.flags.push(`primary-actions ${t} ${pa.count} > ${cfg.laws.primaryActionsTarget}`);
      if (cs && cs.accent > cfg.laws.accentMaxShare) uiLaws.flags.push(`accent ${t} ${pct(cs.accent)} > ${pct(cfg.laws.accentMaxShare)}`);
    }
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
    const heavyReasons = heavyFor(values, score, cfg);
    const ctaFlags = genericCtaFlags(s, ctaLabels, vw);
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
      genericCtas: ctaFlags.length,
      genericCtaFlags: ctaFlags,
      score,
      terms,
      heavy: heavyReasons.length > 0,
      heavyReasons,
      deadEnd: dead.has(s.id),
      edgesNotRecorded: lost.get(s.id) ?? null,
      uiLaws,
    };
  });
}

function pct(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** Zeigarnik check of a found flow: `states` is the path's states, start first; `steps` its step count. */
export function flowProgress(g: Graph, states: string[], steps: number, cfg: DigestConfig): FlowProgress {
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const checked = [...new Set(states.length > 1 ? states.slice(1) : states)];
  const indicators: FlowProgress['indicators'] = {};
  for (const id of checked) {
    const st = byId.get(id);
    const k = st ? progressIndicatorOf(st) : undefined;
    indicators[id] = k === undefined ? 'unknown' : k;
  }
  const missing = checked.filter((id) => indicators[id] === null);
  const unknown = checked.filter((id) => indicators[id] === 'unknown');
  const minSteps = cfg.laws.progressMinSteps;
  const required = steps > minSteps;
  return { required, minSteps, checked, indicators, missing, unknown, flagged: required && missing.length > 0 };
}

// ---------- flows ----------

/** Shortest path (fewest edges) from `from` to any state matching `goal`. Ties: edge order. */
function shortestPath(g: Graph, fwd: Map<string, Edge[]>, from: string, goal: (s: State) => boolean): Edge[] | null {
  const byId = new Map(g.states.map((s) => [s.id, s]));
  if (goal(byId.get(from)!)) return [];
  const prev = new Map<string, Edge>();
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of fwd.get(cur) ?? []) {
      const to = e.to!;
      if (seen.has(to) || !byId.has(to)) continue;
      seen.add(to);
      prev.set(to, e);
      if (goal(byId.get(to)!)) {
        const path: Edge[] = [];
        let at = to;
        while (at !== from) {
          const pe = prev.get(at)!;
          path.unshift(pe);
          at = pe.from;
        }
        return path;
      }
      queue.push(to);
    }
  }
  return null;
}

/**
 * The control on a state that finishes a flow (`finalAction`), matched as the crawler's result probe
 * matches it: the regex against the click label (`click button "Publish"`) or the control's name.
 * The graph's edge for it when there is one, else a never-pressed edge built from the state's control
 * list: a mapped control the crawl did not press (or record) is still there. When nothing matches,
 * the error names the pattern, the state, and the controls the state lists.
 */
export function finalActionOn(g: Graph, stateId: string, pattern: string): { edge: Edge } | { error: string } {
  const re = new RegExp(pattern, 'i');
  const st = g.states.find((s) => s.id === stateId);
  const byKey = new Map((st?.controls ?? []).map((c) => [c.key, c]));
  const named = (e: Edge) => { const c = e.action.controlKey ? byKey.get(e.action.controlKey) : undefined; return !!c && re.test(c.name); };
  const edge = g.edges.find((e) => e.from === stateId && (re.test(e.label) || named(e)));
  if (edge) return { edge };
  const where = st ? `state ${stateId} (${st.route})` : `state ${stateId}`;
  const matches = (c: Control) => re.test(c.name) || re.test(`click ${c.role} "${c.name || '(unnamed)'}"`);
  const all = (st?.controls ?? []).filter(matches);
  const c = all.find((x) => !x.disabled && x.visibility !== 'hidden');
  if (c) {
    return { edge: { from: stateId, to: null, action: { type: 'click', controlKey: c.key, value: c.href }, label: `click ${c.role} "${c.name || '(unnamed)'}"`, activated: false, risk: c.risk, targetUrl: c.href, note: null } };
  }
  if (all.length) {
    const why = all.map((x) => `${x.role} "${x.name}" is ${x.disabled ? 'disabled' : 'hidden'}`).join(', ');
    return { error: `final action /${pattern}/ not found on ${where}: ${why}` };
  }
  const names = (st?.controls ?? []).filter((x) => x.name).map((x) => `"${x.name}"`);
  const listed = names.length ? `; it lists ${names.slice(0, 12).join(', ')}${names.length > 12 ? `, and ${names.length - 12} more` : ''}` : '; it lists no named controls';
  return { error: `final action /${pattern}/ not found on ${where}: no control's name or click label matches${listed}` };
}

function findPath(g: Graph, spec: FlowSpec, fwd: Map<string, Edge[]>): { start: string; path: Edge[] } | { error: string } {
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
  const legs = [...(spec.via ?? []), spec.goal!];
  for (const [i, m] of legs.entries()) {
    // Several states can match the goal; prefer one that carries the final action.
    const last = i === legs.length - 1;
    const fa = last ? spec.finalAction : undefined;
    const withFinal = fa ? shortestPath(g, fwd, cur, (s) => stateMatches(s, m) && 'edge' in finalActionOn(g, s.id, fa)) : null;
    const leg = withFinal ?? shortestPath(g, fwd, cur, (s) => stateMatches(s, m));
    if (!leg) return { error: i < legs.length - 1 ? `via ${i + 1} not reachable` : 'goal not reachable' };
    path.push(...leg);
    if (leg.length) cur = leg[leg.length - 1].to!;
  }
  return { start: startState.id, path };
}

/**
 * The route part of a flow over the graph: its start state and the edges to its goal (through each
 * `via`), or why there is none. A goal with only a `result` is the start state itself. The crawler's
 * result probe replays exactly this path (src/crawler.ts probeResults).
 */
export function flowRoute(g: Graph, spec: FlowSpec): { start: string; path: Edge[] } | { error: string } {
  return findPath(g, spec, forwardEdges(g));
}

/**
 * Measures one flow. A flow with a result goal (`goal.result`) takes its final press and its outcome
 * from `results` (results.json, written by the crawler's result probe): its steps count the press,
 * it is found only when the result appeared, and its press-to-result and start-to-result times feed
 * the `resultMs` and `timeToResultMs` thresholds. Without a matching probe it is reported
 * `not-probed`, never dropped. A flow without one is measured from the graph alone, as before.
 */
export function measureFlow(g: Graph, spec: FlowSpec, cfg: DigestConfig, dead = deadEnds(g), results: ResultsFile | null = null): FlowMeasures {
  const fwd = forwardEdges(g);
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const goal = resultGoalOf(spec);
  const outcome: ResultOutcome | null = goal ? outcomeFor(results, spec) : null;
  const flowResult = (status: FlowResult['status'], reason: string | null): FlowResult => ({
    status, signal: outcome?.signal ?? null, detail: outcome?.detail ?? null, reason, pressed: outcome?.pressed ?? null,
    resultMs: outcome?.resultMs ?? null, timeToResultMs: outcome?.timeToResultMs ?? null, timeoutMs: goal?.timeoutMs ?? RESULT_TIMEOUT_MS,
    blockedRequests: outcome?.blockedRequests ?? [],
  });
  const base: FlowMeasures = {
    name: spec.name, description: spec.description ?? null, found: false, reason: null, path: [], states: [],
    steps: 0, clicks: 0, typingFields: 0, screens: 0, branches: 0, deadEnds: 0, deadEndStates: [], long: false, longReasons: [],
    resultStatus: 'route-only', result: null, progress: null,
  };
  const r = findPath(g, spec, fwd);
  if ('error' in r) {
    if (!goal) return { ...base, reason: r.error };
    return { ...base, reason: r.error, resultStatus: 'not-reached', result: flowResult('not-reached', r.error) };
  }
  const states = [r.start, ...r.path.map((e) => e.to!)];
  const steps: FlowStep[] = r.path.map((e) => ({ from: e.from, to: e.to, label: e.label, type: e.action.type, activated: e.activated }));
  const last = states[states.length - 1];
  let finEdge: Edge | null = null;
  let result: FlowResult | null = null;
  if (goal) {
    // The probe, not the graph, says whether the final action was there and what it did: a press
    // whose result changes neither the route nor the structure leaves no edge.
    if (!outcome) {
      result = flowResult('not-probed', results
        ? 'results.json has no probe of this version of the flow (re-crawl to probe it)'
        : 'no results.json in the run: the crawl did not finish, or ran without this result goal (re-crawl to probe it)');
    } else {
      result = flowResult(outcome.status, outcome.reason);
      if (outcome.pressed !== null && outcome.status !== 'blocked-by-safety' && outcome.status !== 'final-action-not-found') {
        steps.push({ from: last, to: last, label: outcome.pressed, type: 'click', activated: true });
      }
    }
  } else if (spec.finalAction) {
    const found = finalActionOn(g, last, spec.finalAction);
    if ('error' in found) return { ...base, reason: found.error, states, path: steps };
    const fin = found.edge;
    finEdge = fin;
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
  const progress = flowProgress(g, states, m.steps, cfg);
  if (result === null) return { ...base, found: true, path: steps, states, ...m, deadEndStates, long: longReasons.length > 0, longReasons, progress };
  // A result flow is found only when its result appeared; otherwise it stays listed, with why.
  const reached = result.status === 'reached';
  if (reached) {
    for (const k of RESULT_MEASURE_KEYS) {
      const limit = cfg.thresholds.flow[k];
      const v = result[k];
      if (limit !== undefined && v !== null && v >= limit) longReasons.push(`${k} ${v} >= ${limit}`);
    }
  }
  return {
    ...base, found: reached, reason: reached ? null : `result ${result.status}${result.reason ? `: ${result.reason}` : ''}`, path: steps, states, ...m,
    deadEndStates, long: longReasons.length > 0, longReasons, resultStatus: result.status, result, progress,
  };
}

/** `results`: the run's results.json (readResults, src/result-goal.ts), for flows with a result goal. */
export function measure(g: Graph, cfg: DigestConfig, contrast?: ContrastReport | null, allowedOrigins: string[] = [], results: ResultsFile | null = null): MeasuresReport {
  if (contrast && contrast.snapshotId !== g.snapshot.id) {
    throw new Error(`contrast report is for ${contrast.snapshotId}, not ${g.snapshot.id}`);
  }
  const lost = lostEdges(g);
  const dead = deadEnds(g, lost);
  const screens = measureScreens(g, cfg, contrast, allowedOrigins);
  return {
    measuresVersion: MEASURES_VERSION,
    snapshotId: g.snapshot.id,
    target: g.snapshot.target,
    role: g.snapshot.role,
    viewport: g.snapshot.viewport.name,
    contrastThemes: contrast?.themes ?? [],
    config: cfg,
    screens,
    flows: cfg.flows.map((f) => measureFlow(g, f, cfg, dead, results)),
    deadEnds: [...dead],
    genericCtas: genericCtaTotals(screens),
    edgesNotRecorded: [...lost.keys()],
  };
}
