// Chart: turns snapshots (graph.json, plus measures.json when `ariadne digest` has run) into the
// chart model the static viewer reads. One model; layouts are views over it (D0, D14).
// Shapes: docs/chart.md. Keep the two in sync.
import type { ChartConfig } from './chart-config.ts';
import { DEFAULTS, type DigestConfig } from './config.ts';
import { measure } from './digest.ts';
import type { Edge, Graph, RiskKind, State } from './model.ts';

export const CHART_VERSION = 1;

// ---------- the subset of measures.json the chart reads (src/digest.ts, PANT-1388) ----------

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
  /** Result goals (src/result-goal.ts); absent in measures.json written before them. */
  resultStatus?: string;
  result?: { status: string; signal: string | null; detail?: string | null; reason: string | null; resultMs: number | null; timeToResultMs: number | null } | null;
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
  /** 'route-only', or the result goal's status (reached, result-timeout, final-action-not-found, blocked-by-safety, not-reached, not-probed). */
  resultStatus: string;
  /** Press to result and flow start to result, ms (a reached result goal only). */
  resultMs: number | null;
  timeToResultMs: number | null;
  /** The result signal that fired (a reached result goal only). */
  resultSignal: string | null;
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
  /** "measures.json" when `ariadne digest` had run; "computed" when the chart ran measure() itself
   * at build time (same score, no contrast audit). */
  scoreSource: 'measures.json' | 'computed';
  /** measures.json existed but did not cover every state (crawl resumed after measuring), so it was ignored. */
  measuresStale: boolean;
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
    resultStatus: f.resultStatus ?? 'route-only',
    resultMs: f.result?.resultMs ?? null,
    timeToResultMs: f.result?.timeToResultMs ?? null,
    resultSignal: f.result?.signal ?? null,
  };
}

export interface SnapshotInput {
  graph: Graph;
  /** measures.json from `ariadne digest`. When absent the chart computes the same report itself. */
  measures?: MeasuresLike | null;
  /** Used only when `measures` is absent. Defaults to the crawl defaults (src/config.ts). */
  measureConfig?: DigestConfig;
  allowedOrigins?: string[];
  /** Site-relative screenshot path per state id (the site builder copies the files). */
  screenshots?: Record<string, string>;
}

/** Builds one snapshot of the chart model. Pure: no I/O, no layout. */
export function chartSnapshot(input: SnapshotInput, cfg: ChartConfig): ChartSnapshot {
  const { graph: g } = input;
  if (input.measures && input.measures.snapshotId !== g.snapshot.id) {
    throw new Error(`measures.json is for ${input.measures.snapshotId}, not ${g.snapshot.id}`);
  }
  // A crawl resumed after `ariadne digest` keeps its snapshot id, so measures.json can miss states.
  // Then it is stale: compute fresh measures rather than mix two models.
  const given = input.measures ? new Set(input.measures.screens.map((s) => s.stateId)) : null;
  const stale = !!given && g.states.some((s) => !given.has(s.id));
  const measures: MeasuresLike =
    input.measures && !stale ? input.measures : measure(g, input.measureConfig ?? DEFAULTS.measure, null, input.allowedOrigins ?? []);
  const ms = new Map(measures.screens.map((s) => [s.stateId, s]));
  const ends = new Set(measures.deadEnds ?? []);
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
    const mm = ms.get(s.id)!;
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
      score: mm.score,
      heavy: mm.heavy,
      heavyReasons: mm.heavyReasons ?? [],
      deadEnd: mm.deadEnd ?? ends.has(s.id),
      m: {
        controls: mm.controls ?? s.controls.filter((c) => c.visibility !== 'hidden').length,
        aboveFold: mm.controlsAboveFold ?? null,
        hidden: mm.controlsHidden ?? null,
        words: mm.words ?? null,
        sections: mm.sections ?? null,
        fields: mm.fields ?? null,
        required: mm.requiredFields ?? null,
        depth: mm.depth ?? s.depth,
        modals: mm.modals ?? s.dialogs.length,
        linksOut: mm.linksOut ?? null,
        contrast: mm.contrastFailures ?? null,
        blocked: blocked.length,
        out: outDeg.get(s.id) ?? 0,
        in: inDeg.get(s.id) ?? 0,
      },
      terms: (mm.terms ?? []).map((t) => ({ measure: t.measure, value: t.value, points: t.points })),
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
    scoreSource: input.measures && !stale ? 'measures.json' : 'computed',
    measuresStale: stale,
    contrastThemes: measures.contrastThemes ?? [],
    nodes,
    edges,
    flows: (measures.flows ?? []).map((f) => chartFlow(f, edgeIds)),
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
