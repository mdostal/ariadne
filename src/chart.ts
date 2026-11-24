// Chart: turns snapshots (graph.json, plus measures.json when `ariadne measure` has run) into the
// chart model the static viewer reads. One model; layouts are views over it (D0, D8).
// Shapes: docs/chart.md. Keep the two in sync.
import { FALLBACK_MEASURES, type ChartConfig, type FallbackMeasure } from './chart-config.ts';
import type { Control, Edge, Graph, RiskKind, State } from './model.ts';

export const CHART_VERSION = 1;

/** Roles of form fields. Matches FIELD_ROLES in measures (PANT-1388). */
const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton']);

// ---------- the subset of measures.json the chart reads (src/measure.ts, PANT-1388) ----------

export interface MeasuresScreenLike {
  stateId: string;
  score: number;
  heavy: boolean;
  heavyReasons?: string[];
  deadEnd?: boolean;
  controls?: number;
  controlsAboveFold?: number;
  controlsHidden?: number;
  words?: number;
  sections?: number | null;
  fields?: number;
  requiredFields?: number;
  depth?: number;
  modals?: number;
  linksOut?: number;
  contrastFailures?: number | null;
  contrast?: Record<string, number | null>;
  terms?: { measure: string; value: number; points: number }[];
}

export interface MeasuresFlowLike {
  name: string;
  description?: string | null;
  found: boolean;
  reason?: string | null;
  path: { from: string; to: string | null; label: string; activated: boolean }[];
  states?: string[];
  steps: number;
  clicks?: number;
  typingFields?: number;
  screens?: number;
  branches?: number;
  long?: boolean;
  longReasons?: string[];
}

export interface MeasuresLike {
  snapshotId: string;
  screens: MeasuresScreenLike[];
  flows?: MeasuresFlowLike[];
  deadEnds?: string[];
  contrastThemes?: string[];
}

// ---------- chart model ----------

export interface ChartTerm {
  measure: string;
  value: number;
  points: number;
}

/** One screen state. `m` holds the measures shown in the panel and usable in filters. */
export interface ChartNode {
  id: string;
  label: string;
  title: string;
  route: string;
  url: string;
  entryUrl: string | null;
  section: string;
  dialogs: string[];
  tabs: string[];
  score: number;
  heavy: boolean;
  heavyReasons: string[];
  deadEnd: boolean;
  /** Measures by name: controls, aboveFold, hidden, words, fields, required, depth, modals, linksOut,
   * contrast (null if not audited), blocked, out, in. */
  m: Record<string, number | null>;
  terms: ChartTerm[];
  /** Path relative to the site root, or null. */
  screenshot: string | null;
  /** [role, name, visibility, risk] for up to maxControlsListed controls, visible first. */
  controls: [string, string, string, RiskKind | null][];
  /** Actions mapped but never pressed (risky, outbound, budget). */
  blocked: { label: string; risk: RiskKind | null; note: string | null; targetUrl: string | null }[];
  /** Layout position (centre), when the build computed one. */
  x?: number;
  y?: number;
}

/** All actions from one state to another, merged. */
export interface ChartEdge {
  id: string;
  from: string;
  to: string;
  count: number;
  labels: string[];
  /** True if at least one of the actions was really performed (the rest were inferred from links). */
  activated: boolean;
}

export interface ChartFlow {
  name: string;
  description: string | null;
  found: boolean;
  reason: string | null;
  steps: number;
  clicks: number | null;
  screens: number | null;
  long: boolean;
  longReasons: string[];
  /** States on the path, in order. */
  states: string[];
  /** Chart edge ids on the path. */
  edges: string[];
  /** Final mapped-but-never-pressed step, if the flow ends on one (e.g. "Publish"). */
  endsOnBlocked: string | null;
}

export interface ChartSection {
  id: string;
  label: string;
  count: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface ChartSnapshot {
  id: string;
  target: string;
  role: string;
  viewport: { name: string; width: number; height: number };
  appVersion: string | null;
  startedAt: string;
  status: string;
  stopReason: string | null;
  /** "measures" when measures.json was used, "fallback" when the score came from the graph alone. */
  scoreSource: 'measures' | 'fallback';
  contrastThemes: string[];
  nodes: ChartNode[];
  edges: ChartEdge[];
  flows: ChartFlow[];
  sections: ChartSection[];
  laidOut: boolean;
}

export interface ChartData {
  chartVersion: number;
  title: string;
  generatedAt: string;
  ariadneVersion: string;
  config: Pick<ChartConfig, 'scoreBins' | 'nodeSize' | 'filters' | 'elk'>;
  snapshots: ChartSnapshot[];
}

// ---------- helpers ----------

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Section (nav area) of a route: the first configured match, else its first `depth` segments. */
export function sectionOf(route: string, cfg: Pick<ChartConfig, 'sectionDepth' | 'sections'>): string {
  for (const s of cfg.sections) if (new RegExp(s.match).test(route)) return s.name;
  const path = route.split(/[?#]/)[0] ?? '/';
  const segs = path.split('/').filter(Boolean);
  if (!segs.length || cfg.sectionDepth === 0) return '/';
  return '/' + segs.slice(0, cfg.sectionDepth).join('/');
}

/** Short node label: the first heading or title, the dialog if one is open, and the selected tab. */
export function nodeLabel(s: State): string {
  const base = (s.headings[0] || s.title || s.route).trim();
  const extra = s.dialogs.length ? ` [${s.dialogs[0]}]` : s.selectedTabs.length ? ` (${s.selectedTabs[0]})` : '';
  const text = `${base}${extra}`;
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
}

/**
 * Makes labels distinguishable: screens sharing a label get their query string (if routes differ),
 * then a counter in crawl order ("About ?region=eu", "About #2"). Changes nodes in place.
 */
export function uniqueLabels(nodes: { label: string; route: string }[]): void {
  const group = (key: (n: { label: string }) => string) => {
    const by = new Map<string, { label: string; route: string }[]>();
    for (const n of nodes) by.set(key(n), [...(by.get(key(n)) ?? []), n]);
    return [...by.values()].filter((g) => g.length > 1);
  };
  for (const g of group((n) => n.label)) {
    if (new Set(g.map((n) => n.route)).size < 2) continue;
    for (const n of g) {
      const q = n.route.indexOf('?');
      if (q >= 0) n.label = `${n.label} ${n.route.slice(q)}`;
    }
  }
  for (const g of group((n) => n.label)) g.forEach((n, i) => { if (i > 0) n.label = `${n.label} #${i + 1}`; });
}

function isOutbound(c: Control, appOrigin: string | null): boolean {
  if (c.risk === 'outbound') return true;
  if (!c.href) return false;
  const o = originOf(c.href);
  return !!o && !!appOrigin && o !== appOrigin && /^https?:/.test(c.href);
}

/** Measures a graph alone gives, for the fallback score and the panel. */
export function graphMeasures(s: State, appOrigin: string | null): Record<FallbackMeasure | 'hidden', number> {
  const shown = s.controls.filter((c) => c.visibility !== 'hidden');
  return {
    controls: shown.length,
    controlsAboveFold: s.controls.filter((c) => c.visibility === 'visible').length,
    hidden: s.controls.length - shown.length,
    words: Math.round(s.textLength / 6),
    fields: shown.filter((c) => FIELD_ROLES.has(c.role)).length,
    depth: s.depth,
    modals: s.dialogs.length,
    linksOut: shown.filter((c) => isOutbound(c, appOrigin)).length,
  };
}

/** score = 100 * sum(w * v / (v + scale)) / sum(w), the same shape as the measures score. */
export function fallbackScore(
  values: Record<FallbackMeasure, number>,
  fb: ChartConfig['fallback'],
): { score: number; terms: ChartTerm[]; heavy: boolean; heavyReasons: string[] } {
  const totalW = FALLBACK_MEASURES.reduce((a, k) => a + fb.weights[k], 0) || 1;
  const terms: ChartTerm[] = [];
  let score = 0;
  for (const k of FALLBACK_MEASURES) {
    const v = Math.max(0, values[k]);
    const pts = (100 * fb.weights[k] * (v / (v + fb.scales[k]))) / totalW;
    score += pts;
    terms.push({ measure: k, value: v, points: Math.round(pts * 10) / 10 });
  }
  terms.sort((a, b) => b.points - a.points);
  score = Math.round(score * 10) / 10;
  const heavyReasons: string[] = [];
  if (score >= fb.heavy.score) heavyReasons.push(`score ${score} >= ${fb.heavy.score}`);
  for (const k of FALLBACK_MEASURES) {
    const t = fb.heavy[k];
    if (t !== undefined && values[k] >= t) heavyReasons.push(`${k} ${values[k]} >= ${t}`);
  }
  return { score, terms, heavy: heavyReasons.length > 0, heavyReasons };
}

/** Explored states with no action leading to another state (only Back gets you out). */
export function deadEnds(g: Graph): Set<string> {
  const forward = new Set<string>();
  for (const e of g.edges) if (e.to && e.to !== e.from) forward.add(e.from);
  return new Set(g.states.filter((s) => s.explored && !forward.has(s.id)).map((s) => s.id));
}

function edgeId(from: string, to: string): string {
  return `${from}>${to}`;
}

function mergeEdges(edges: Edge[]): ChartEdge[] {
  const byKey = new Map<string, ChartEdge>();
  for (const e of edges) {
    if (!e.to || e.to === e.from) continue;
    const id = edgeId(e.from, e.to);
    let ce = byKey.get(id);
    if (!ce) {
      ce = { id, from: e.from, to: e.to, count: 0, labels: [], activated: false };
      byKey.set(id, ce);
    }
    ce.count++;
    if (ce.labels.length < 5 && !ce.labels.includes(e.label)) ce.labels.push(e.label);
    if (e.activated) ce.activated = true;
  }
  return [...byKey.values()];
}

function chartFlow(f: MeasuresFlowLike, edgeIds: Set<string>): ChartFlow {
  const states: string[] = f.states?.length ? [...f.states] : [];
  if (!states.length && f.path.length) {
    states.push(f.path[0]!.from);
    for (const p of f.path) if (p.to) states.push(p.to);
  }
  const edges: string[] = [];
  let endsOnBlocked: string | null = null;
  for (const p of f.path) {
    if (p.to) {
      const id = edgeId(p.from, p.to);
      if (edgeIds.has(id)) edges.push(id);
    } else endsOnBlocked = p.label;
  }
  return {
    name: f.name,
    description: f.description ?? null,
    found: f.found,
    reason: f.reason ?? null,
    steps: f.steps,
    clicks: f.clicks ?? null,
    screens: f.screens ?? null,
    long: !!f.long,
    longReasons: f.longReasons ?? [],
    states,
    edges,
    endsOnBlocked,
  };
}

export interface SnapshotInput {
  graph: Graph;
  measures?: MeasuresLike | null;
  /** Site-relative screenshot path per state id (the site builder copies the files). */
  screenshots?: Record<string, string>;
}

/** Builds one snapshot of the chart model. Pure: no I/O, no layout. */
export function chartSnapshot(input: SnapshotInput, cfg: ChartConfig): ChartSnapshot {
  const { graph: g } = input;
  const measures = input.measures && input.measures.snapshotId === g.snapshot.id ? input.measures : null;
  if (input.measures && !measures) {
    throw new Error(`measures.json is for ${input.measures.snapshotId}, not ${g.snapshot.id}`);
  }
  const appOrigin = originOf(g.snapshot.startUrl);
  const ms = new Map((measures?.screens ?? []).map((s) => [s.stateId, s]));
  const ends = measures?.deadEnds ? new Set(measures.deadEnds) : deadEnds(g);
  const edges = mergeEdges(g.edges);
  const outDeg = new Map<string, number>();
  const inDeg = new Map<string, number>();
  for (const e of edges) {
    outDeg.set(e.from, (outDeg.get(e.from) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }
  const blockedBy = new Map<string, ChartNode['blocked']>();
  for (const e of g.edges) {
    if (e.to) continue;
    const list = blockedBy.get(e.from) ?? [];
    list.push({ label: e.label, risk: e.risk, note: e.note, targetUrl: e.targetUrl });
    blockedBy.set(e.from, list);
  }
  const visRank: Record<string, number> = { visible: 0, folded: 1, hidden: 2 };

  const nodes: ChartNode[] = g.states.map((s) => {
    const gm = graphMeasures(s, appOrigin);
    const mm = ms.get(s.id);
    const fb = mm ? null : fallbackScore(gm, cfg.fallback);
    const blocked = blockedBy.get(s.id) ?? [];
    const sorted = [...s.controls].sort((a, b) => (visRank[a.visibility] ?? 3) - (visRank[b.visibility] ?? 3));
    return {
      id: s.id,
      label: nodeLabel(s),
      title: s.title,
      route: s.route,
      url: s.url,
      entryUrl: s.entryUrl,
      section: sectionOf(s.route, cfg),
      dialogs: s.dialogs,
      tabs: s.selectedTabs,
      score: mm ? mm.score : fb!.score,
      heavy: mm ? mm.heavy : fb!.heavy,
      heavyReasons: mm ? mm.heavyReasons ?? [] : fb!.heavyReasons,
      deadEnd: mm?.deadEnd ?? ends.has(s.id),
      m: {
        controls: mm?.controls ?? gm.controls,
        aboveFold: mm?.controlsAboveFold ?? gm.controlsAboveFold,
        hidden: mm?.controlsHidden ?? gm.hidden,
        words: mm?.words ?? gm.words,
        sections: mm?.sections ?? null,
        fields: mm?.fields ?? gm.fields,
        required: mm?.requiredFields ?? null,
        depth: mm?.depth ?? gm.depth,
        modals: mm?.modals ?? gm.modals,
        linksOut: mm?.linksOut ?? gm.linksOut,
        contrast: mm?.contrastFailures ?? null,
        blocked: blocked.length,
        out: outDeg.get(s.id) ?? 0,
        in: inDeg.get(s.id) ?? 0,
      },
      terms: mm ? (mm.terms ?? []).map((t) => ({ measure: t.measure, value: t.value, points: t.points })) : fb!.terms,
      screenshot: input.screenshots?.[s.id] ?? null,
      controls: sorted.slice(0, cfg.maxControlsListed).map((c) => [c.role, c.name, c.visibility, c.risk]),
      blocked,
    };
  });

  uniqueLabels(nodes);

  const counts = new Map<string, number>();
  for (const n of nodes) counts.set(n.section, (counts.get(n.section) ?? 0) + 1);
  const sections = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([id, count]) => ({ id, label: id, count }));

  const edgeIds = new Set(edges.map((e) => e.id));
  return {
    id: g.snapshot.id,
    target: g.snapshot.target,
    role: g.snapshot.role,
    viewport: { name: g.snapshot.viewport.name, width: g.snapshot.viewport.width, height: g.snapshot.viewport.height },
    appVersion: g.snapshot.appVersion,
    startedAt: g.snapshot.startedAt,
    status: g.snapshot.status,
    stopReason: g.snapshot.stopReason,
    scoreSource: measures ? 'measures' : 'fallback',
    contrastThemes: measures?.contrastThemes ?? [],
    nodes,
    edges,
    flows: (measures?.flows ?? []).map((f) => chartFlow(f, edgeIds)),
    sections,
    laidOut: false,
  };
}

export function chartData(snaps: ChartSnapshot[], cfg: ChartConfig, meta: { title: string; ariadneVersion: string; now?: Date }): ChartData {
  return {
    chartVersion: CHART_VERSION,
    title: meta.title,
    generatedAt: (meta.now ?? new Date()).toISOString(),
    ariadneVersion: meta.ariadneVersion,
    config: { scoreBins: cfg.scoreBins, nodeSize: cfg.nodeSize, filters: cfg.filters, elk: cfg.elk },
    snapshots: snaps,
  };
}

/** Node diameter in px: sqrt scale over controls. Same formula as the viewer (src/viewer/shared.js). */
export function nodeSize(controls: number, ns: ChartConfig['nodeSize']): number {
  const t = Math.sqrt(Math.min(Math.max(controls, 0), ns.sizeMaxControls) / ns.sizeMaxControls);
  return Math.round(ns.min + (ns.max - ns.min) * t);
}
