// Release diff (`ariadne diff`, PANT-1392): what got simpler or more complex between two snapshots of
// one target, role and viewport. A pure function of two snapshots (graph.json, plus the digest's
// measures.json and the contrast pass's contrast.json when present): no browser, no lock, no clock.
// Definitions: docs/diff.md. Keep the two in sync.
//
// Matching: states by signature id (the same screen hashes to the same id across runs, D1), edges by
// (from state, action type, label, value), flows by name, contrast results by (state, theme).
// Ported from PR #7's src/diff.ts (pant-1574-flayr-signed-in-crawls) onto the dev model and digest.
import type { DiffConfig } from './config.ts';
import { contrastCoverage, coverageIncomplete, coverageText, type ContrastCoverage, type ContrastReport, type ContrastResult } from './contrast.ts';
import type { PixelReport, PixelScreen } from './diff-pixels.ts';
import type { FlowMeasures, MeasuresReport, ScreenMeasures } from './digest.ts';
import type { Edge, Graph, State } from './model.ts';

export const DIFF_VERSION = 1;

/** One side of the diff. `measures` and `contrast` are optional: without them those sections are empty and say so. */
export interface DiffSide {
  graph: Graph;
  measures?: MeasuresReport | null;
  contrast?: ContrastReport | null;
}

export interface SnapshotHead {
  id: string;
  appVersion: string | null;
  /** The pinned commit, when the snapshot crawled a pinned deployment (D17). */
  commit: string | null;
  status: Graph['snapshot']['status'];
  finishedAt: string | null;
  states: number;
  edges: number;
  /** Non-hidden controls summed over every state. */
  controls: number;
  /** Mean digest score over every screen, or null without measures. */
  meanScore: number | null;
  heavyScreens: number | null;
  deadEnds: number | null;
  /** Failing elements over every audited (state, theme), or null without a contrast report. */
  contrastFailures: number | null;
  /** Per theme, states audited out of all the snapshot's states, or null without a contrast report. */
  contrastCoverage: ContrastCoverage | null;
  measures: boolean;
  contrast: boolean;
}

export interface ScreenBrief {
  id: string;
  route: string;
  title: string;
  controls: number;
  score: number | null;
}

export interface ScreenChange {
  id: string;
  route: string;
  title: string;
  controls: { old: number; new: number; delta: number };
  score: { old: number; new: number; delta: number } | null;
  /** 'up' more complex, 'down' simpler. Decided by the score when both sides have one, else by controls. */
  direction: 'up' | 'down';
}

export interface EdgeBrief {
  from: string;
  fromRoute: string;
  label: string;
  type: Edge['action']['type'];
  to: string | null;
  risk: Edge['risk'];
}

export interface FlowSide {
  found: boolean;
  steps: number;
  clicks: number;
  typingFields: number;
  screens: number;
}

export interface FlowChange {
  name: string;
  old: FlowSide | null;
  new: FlowSide | null;
  /** longer/shorter by steps; found/lost when the path appeared or went away; added/removed for the flow itself. */
  change: 'longer' | 'shorter' | 'found' | 'lost' | 'added' | 'removed' | 'same';
  stepsDelta: number | null;
}

export interface ContrastChange {
  stateId: string;
  route: string;
  title: string;
  theme: string;
  old: number | null;
  new: number;
  delta: number;
  /** axe targets failing now that did not fail before (at most the report's kept nodes). */
  newTargets: string[];
}

export interface RouteCoverage {
  pattern: string;
  reached: boolean;
  routes: string[];
}

export interface GraphDiff {
  diffVersion: number;
  target: string;
  role: string;
  viewport: string;
  old: SnapshotHead;
  new: SnapshotHead;
  /** Set when the two snapshots are not comparable (different target, role or viewport). */
  mismatch: string | null;
  /** Why added/removed may reflect crawl coverage rather than the release (a side did not finish). */
  caveats: string[];
  routesAdded: string[];
  routesRemoved: string[];
  screensAdded: ScreenBrief[];
  screensRemoved: ScreenBrief[];
  /** Edges added or removed between states present in both snapshots, and edges whose target changed. */
  edgesAdded: EdgeBrief[];
  edgesRemoved: EdgeBrief[];
  edgesRetargeted: (EdgeBrief & { oldTo: string | null })[];
  /** Risky controls (mapped, never pressed) present in the new snapshot only, anywhere. */
  riskyAdded: EdgeBrief[];
  /** States in both whose complexity moved past the thresholds, largest move first. */
  complexityUp: ScreenChange[];
  complexityDown: ScreenChange[];
  flows: FlowChange[];
  /** (state, theme) pairs audited ok on both sides with more failures now; and failures on screens new in this release. */
  contrastNew: ContrastChange[];
  contrastFixed: ContrastChange[];
  deadEndsAdded: { id: string; route: string; title: string }[];
  deadEndsRemoved: { id: string; route: string; title: string }[];
  coverage: RouteCoverage[];
  /**
   * Pixel change of screens in both snapshots, from the two runs' own screenshots (PANT-3584, D19
   * amendment; src/diff-pixels.ts). Filled in by `ariadne diff` after diffSnapshots (which leaves it
   * null); null when diff.pixels is off. Report only: not in the headline, the score or diffIsNotable.
   */
  pixels: PixelReport | null;
  config: DiffConfig;
}

// ---------- helpers ----------

const sorted = (xs: Iterable<string>): string[] => [...xs].sort();
const round1 = (x: number): number => Math.round(x * 10) / 10;
const bareRoute = (r: string): string => r.split('?')[0];

/** Non-hidden interactive controls of a state (the digest's `controls`, computed from the graph). */
export function visibleControls(s: State): number {
  return s.controls.filter((c) => c.visibility !== 'hidden').length;
}

/** The identity of an edge across snapshots: same source screen, same kind of action, same label and value. */
export function edgeKey(e: Edge): string {
  return [e.from, e.action.type, e.label, e.action.value ?? ''].join('\u0000');
}

function okResults(c: ContrastReport | null | undefined): Map<string, ContrastResult> {
  const out = new Map<string, ContrastResult>();
  for (const [stateId, themes] of Object.entries(c?.states ?? {})) {
    for (const [theme, r] of Object.entries(themes)) if (r.status === 'ok') out.set(`${stateId}\u0000${theme}`, r);
  }
  return out;
}

function head(side: DiffSide): SnapshotHead {
  const g = side.graph;
  const m = side.measures ?? null;
  const ok = okResults(side.contrast);
  return {
    id: g.snapshot.id,
    appVersion: g.snapshot.appVersion,
    commit: g.snapshot.pin?.commit ?? null,
    status: g.snapshot.status,
    finishedAt: g.snapshot.finishedAt,
    states: g.states.length,
    edges: g.edges.length,
    controls: g.states.reduce((n, s) => n + visibleControls(s), 0),
    meanScore: m && m.screens.length ? round1(m.screens.reduce((n, s) => n + s.score, 0) / m.screens.length) : null,
    heavyScreens: m ? m.screens.filter((s) => s.heavy).length : null,
    deadEnds: m ? m.deadEnds.length : null,
    contrastFailures: side.contrast ? [...ok.values()].reduce((n, r) => n + r.failures, 0) : null,
    contrastCoverage: side.contrast ? contrastCoverage(g.states.map((s) => s.id), side.contrast) : null,
    measures: !!m,
    contrast: !!side.contrast,
  };
}

export function routeCoverage(g: Graph, patterns: string[]): RouteCoverage[] {
  const routes = sorted(new Set(g.states.map((s) => bareRoute(s.route))));
  return patterns.map((p) => {
    const re = new RegExp(p);
    const hit = routes.filter((r) => re.test(r));
    return { pattern: p, reached: hit.length > 0, routes: hit };
  });
}

function flowSide(f: FlowMeasures | undefined): FlowSide | null {
  return f ? { found: f.found, steps: f.steps, clicks: f.clicks, typingFields: f.typingFields, screens: f.screens } : null;
}

function flowChange(name: string, o: FlowSide | null, n: FlowSide | null, minSteps: number): FlowChange {
  const base = { name, old: o, new: n };
  if (!o) return { ...base, change: 'added', stepsDelta: null };
  if (!n) return { ...base, change: 'removed', stepsDelta: null };
  if (o.found && !n.found) return { ...base, change: 'lost', stepsDelta: null };
  if (!o.found && n.found) return { ...base, change: 'found', stepsDelta: null };
  if (!o.found && !n.found) return { ...base, change: 'same', stepsDelta: null };
  const d = n.steps - o.steps;
  return { ...base, change: d >= minSteps ? 'longer' : -d >= minSteps ? 'shorter' : 'same', stepsDelta: d };
}

// ---------- the diff ----------

/** Compare `a` (the last snapshot) with `b` (this release's). */
export function diffSnapshots(a: DiffSide, b: DiffSide, cfg: DiffConfig): GraphDiff {
  const sa = a.graph.snapshot;
  const sb = b.graph.snapshot;
  const mismatch =
    sa.target !== sb.target ? `target ${sa.target} vs ${sb.target}`
    : sa.role !== sb.role ? `role ${sa.role} vs ${sb.role}`
    : sa.viewport.name !== sb.viewport.name ? `viewport ${sa.viewport.name} vs ${sb.viewport.name}`
    : null;
  const caveats: string[] = [];
  for (const [which, s] of [['old', sa], ['new', sb]] as const) {
    if (s.status !== 'complete') caveats.push(`the ${which} snapshot is ${s.status}: screens and edges it did not reach show as ${which === 'old' ? 'added' : 'removed'}`);
  }
  if (sa.configHash !== sb.configHash) caveats.push('the two crawls used different crawl configs (configHash differs): some changes may come from the config, not the release');
  if (!!a.measures !== !!b.measures) caveats.push('only one side has measures.json: scores, flows and dead ends are not compared (run `ariadne digest` on both)');
  if (!!a.contrast !== !!b.contrast) caveats.push('only one side has contrast.json: contrast is not compared (run `ariadne contrast` on both)');
  // A clean contrast result must not hide the screens it never audited (PANT-4396).
  for (const [which, side] of [['old', a], ['new', b]] as const) {
    const c = side.contrast ? contrastCoverage(side.graph.states.map((s) => s.id), side.contrast) : null;
    if (c && coverageIncomplete(c)) caveats.push(`contrast on the ${which} side covers only part of the snapshot (${coverageText(c)}): screens it did not audit are not compared`);
  }

  const ia = new Map(a.graph.states.map((s) => [s.id, s]));
  const ib = new Map(b.graph.states.map((s) => [s.id, s]));
  const scoreA = new Map((a.measures?.screens ?? []).map((s) => [s.stateId, s]));
  const scoreB = new Map((b.measures?.screens ?? []).map((s) => [s.stateId, s]));
  const brief = (s: State, scores: Map<string, ScreenMeasures>): ScreenBrief => ({
    id: s.id, route: s.route, title: s.title, controls: visibleControls(s), score: scores.get(s.id)?.score ?? null,
  });

  // Routes and screens.
  const ra = new Set(a.graph.states.map((s) => s.route));
  const rb = new Set(b.graph.states.map((s) => s.route));
  const screensAdded = b.graph.states.filter((s) => !ia.has(s.id)).map((s) => brief(s, scoreB));
  const screensRemoved = a.graph.states.filter((s) => !ib.has(s.id)).map((s) => brief(s, scoreA));

  // Edges between screens present in both (an edge from a new screen is new by definition).
  const routeIn = (m: Map<string, State>, id: string): string => m.get(id)?.route ?? '?';
  const edgeBrief = (e: Edge, m: Map<string, State>): EdgeBrief => ({ from: e.from, fromRoute: routeIn(m, e.from), label: e.label, type: e.action.type, to: e.to, risk: e.risk });
  const ea = new Map(a.graph.edges.filter((e) => ib.has(e.from)).map((e) => [edgeKey(e), e]));
  const eb = new Map(b.graph.edges.filter((e) => ia.has(e.from)).map((e) => [edgeKey(e), e]));
  const edgesAdded: EdgeBrief[] = [];
  const edgesRetargeted: GraphDiff['edgesRetargeted'] = [];
  for (const [k, e] of eb) {
    const o = ea.get(k);
    if (!o) edgesAdded.push(edgeBrief(e, ib));
    else if (o.to !== e.to && o.activated && e.activated) edgesRetargeted.push({ ...edgeBrief(e, ib), oldTo: o.to });
  }
  const edgesRemoved = [...ea].filter(([k]) => !eb.has(k)).map(([, e]) => edgeBrief(e, ia));
  const riskyKey = (e: Edge, m: Map<string, State>): string => `${routeIn(m, e.from)}\u0000${e.label}\u0000${e.risk}`;
  const riskyOld = new Set(a.graph.edges.filter((e) => e.risk && !e.activated).map((e) => riskyKey(e, ia)));
  const riskySeen = new Set<string>();
  const riskyAdded: EdgeBrief[] = [];
  for (const e of b.graph.edges) {
    if (!e.risk || e.activated) continue;
    const k = riskyKey(e, ib);
    if (riskyOld.has(k) || riskySeen.has(k)) continue;
    riskySeen.add(k);
    riskyAdded.push(edgeBrief(e, ib));
  }

  // Complexity of screens present in both.
  const complexityUp: ScreenChange[] = [];
  const complexityDown: ScreenChange[] = [];
  for (const s of b.graph.states) {
    const o = ia.get(s.id);
    if (!o) continue;
    const co = visibleControls(o);
    const cn = visibleControls(s);
    const mo = scoreA.get(s.id);
    const mn = scoreB.get(s.id);
    const score = mo && mn ? { old: mo.score, new: mn.score, delta: round1(mn.score - mo.score) } : null;
    const controls = { old: co, new: cn, delta: cn - co };
    const byScore = score && Math.abs(score.delta) >= cfg.minScoreDelta ? Math.sign(score.delta) : 0;
    const byControls = Math.abs(controls.delta) >= cfg.minControlsDelta ? Math.sign(controls.delta) : 0;
    // The score decides when both sides have one; controls decide otherwise, or when the score did not move enough.
    const dir = score ? (byScore || (Math.abs(score.delta) < cfg.minScoreDelta ? byControls : 0)) : byControls;
    if (!dir) continue;
    const change: ScreenChange = { id: s.id, route: s.route, title: s.title, controls, score, direction: dir > 0 ? 'up' : 'down' };
    (dir > 0 ? complexityUp : complexityDown).push(change);
  }
  const magnitude = (c: ScreenChange): number => (c.score ? Math.abs(c.score.delta) * 1000 : 0) + Math.abs(c.controls.delta);
  complexityUp.sort((x, y) => magnitude(y) - magnitude(x) || x.route.localeCompare(y.route));
  complexityDown.sort((x, y) => magnitude(y) - magnitude(x) || x.route.localeCompare(y.route));

  // Main flows (the digest's declared flows).
  const flows: FlowChange[] = [];
  if (a.measures && b.measures) {
    const fo = new Map(a.measures.flows.map((f) => [f.name, f]));
    const fn = new Map(b.measures.flows.map((f) => [f.name, f]));
    for (const name of sorted(new Set([...fo.keys(), ...fn.keys()]))) {
      flows.push(flowChange(name, flowSide(fo.get(name)), flowSide(fn.get(name)), cfg.minStepsDelta));
    }
  }

  // Contrast: more failures on a (state, theme) audited ok on both sides, or failures on a new screen.
  const contrastNew: ContrastChange[] = [];
  const contrastFixed: ContrastChange[] = [];
  if (a.contrast && b.contrast) {
    const oa = okResults(a.contrast);
    for (const [k, r] of okResults(b.contrast)) {
      const [stateId, theme] = k.split('\u0000');
      const s = ib.get(stateId);
      const o = oa.get(k);
      const where = { stateId, route: s?.route ?? '?', title: s?.title ?? '', theme };
      if (o) {
        const delta = r.failures - o.failures;
        if (delta === 0) continue;
        const before = new Set(o.nodes.map((n) => n.target));
        const change = { ...where, old: o.failures, new: r.failures, delta, newTargets: r.nodes.map((n) => n.target).filter((t) => !before.has(t)) };
        (delta > 0 ? contrastNew : contrastFixed).push(change);
      } else if (!ia.has(stateId) && r.failures > 0) {
        contrastNew.push({ ...where, old: null, new: r.failures, delta: r.failures, newTargets: r.nodes.map((n) => n.target) });
      }
    }
    contrastNew.sort((x, y) => y.delta - x.delta || x.route.localeCompare(y.route));
    contrastFixed.sort((x, y) => x.delta - y.delta || x.route.localeCompare(y.route));
  }

  const da = new Set(a.measures?.deadEnds ?? []);
  const db = new Set(b.measures?.deadEnds ?? []);
  const both = !!(a.measures && b.measures);
  const where = (m: Map<string, State>, id: string): { id: string; route: string; title: string } => ({ id, route: m.get(id)?.route ?? '?', title: m.get(id)?.title ?? '' });

  return {
    diffVersion: DIFF_VERSION,
    target: sb.target,
    role: sb.role,
    viewport: sb.viewport.name,
    old: head(a),
    new: head(b),
    mismatch,
    caveats,
    routesAdded: sorted([...rb].filter((r) => !ra.has(r))),
    routesRemoved: sorted([...ra].filter((r) => !rb.has(r))),
    screensAdded,
    screensRemoved,
    edgesAdded,
    edgesRemoved,
    edgesRetargeted,
    riskyAdded,
    complexityUp,
    complexityDown,
    flows,
    contrastNew,
    contrastFixed,
    deadEndsAdded: both ? sorted([...db].filter((d) => !da.has(d))).map((id) => where(ib, id)) : [],
    deadEndsRemoved: both ? sorted([...da].filter((d) => !db.has(d))).map((id) => where(ia.has(id) ? ia : ib, id)) : [],
    coverage: routeCoverage(b.graph, cfg.expectRoutes),
    pixels: null,
    config: cfg,
  };
}

/** The one-line verdict counts the release ticket leads with. */
export function diffHeadline(d: GraphDiff): string {
  const longer = d.flows.filter((f) => f.change === 'longer' || f.change === 'lost').length;
  const shorter = d.flows.filter((f) => f.change === 'shorter' || f.change === 'found').length;
  const contrastEls = d.contrastNew.reduce((n, c) => n + c.delta, 0);
  return [
    `screens +${d.screensAdded.length} −${d.screensRemoved.length}`,
    `complexity ${d.complexityUp.length} up, ${d.complexityDown.length} down`,
    `main flows ${longer} longer, ${shorter} shorter`,
    `new contrast failures ${contrastEls} on ${new Set(d.contrastNew.map((c) => c.stateId)).size} screens`,
  ].join('; ');
}

/** True when the diff has something a person should look at (exit code 3 of `ariadne diff --fail-on-notable`). */
export function diffIsNotable(d: GraphDiff): boolean {
  return !!d.mismatch || d.screensRemoved.length > 0 || d.riskyAdded.length > 0 || d.complexityUp.length > 0
    || d.flows.some((f) => f.change === 'longer' || f.change === 'lost' || f.change === 'removed')
    || d.contrastNew.length > 0 || d.deadEndsAdded.length > 0 || d.coverage.some((c) => !c.reached);
}

function isEmpty(d: GraphDiff): boolean {
  return !diffIsNotable(d) && !d.routesAdded.length && !d.screensAdded.length && !d.edgesAdded.length && !d.edgesRemoved.length
    && !d.edgesRetargeted.length && !d.complexityDown.length && !d.flows.some((f) => f.change !== 'same') && !d.contrastFixed.length && !d.deadEndsRemoved.length
    && !looksDifferent(d).length;
}

/** Screens whose images changed (different or resized). Never part of diffIsNotable. */
export function looksDifferent(d: GraphDiff): PixelScreen[] {
  return (d.pixels?.screens ?? []).filter((s) => s.status === 'different' || s.status === 'resized');
}

// ---------- markdown ----------

const md = (s: string): string => s.replace(/[|\\`*_[\]<>]/g, (c) => `\\${c}`);
const code = (s: string): string => `\`${s.replace(/`/g, "'")}\``;
const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
const opt = (v: string | number | null): string => (v === null || v === '' ? '—' : String(v));

/** Failures with the states audited per theme, e.g. `0 (audited light 25/45)`. */
function contrastCell(h: SnapshotHead): string | null {
  if (h.contrastFailures === null) return null;
  const c = h.contrastCoverage;
  if (!c) return String(h.contrastFailures);
  return `${h.contrastFailures} (audited ${Object.entries(c.themes).map(([t, v]) => `${md(t)} ${v.audited}/${c.states}`).join(', ') || 'none'})`;
}

export function diffMarkdown(d: GraphDiff, title = `Release diff: ${d.target} ${d.role} ${d.viewport}`): string {
  const max = d.config.maxListed;
  const L: string[] = [`## ${title}`, '', `**${diffHeadline(d)}**`, ''];
  if (d.mismatch) L.push(`**Not comparable:** ${md(d.mismatch)}.`, '');
  for (const c of d.caveats) L.push(`> Note: ${md(c)}.`);
  if (d.caveats.length) L.push('');

  const row = (k: string, o: string | number | null, n: string | number | null): string => `| ${k} | ${opt(o)} | ${opt(n)} |`;
  L.push('| | last | this release |', '|---|---|---|');
  L.push(
    row('snapshot', code(d.old.id), code(d.new.id)),
    row('app version', d.old.appVersion && code(d.old.appVersion), d.new.appVersion && code(d.new.appVersion)),
    row('commit', d.old.commit && code(d.old.commit.slice(0, 12)), d.new.commit && code(d.new.commit.slice(0, 12))),
    row('status', d.old.status, d.new.status),
    row('screens', d.old.states, d.new.states),
    row('edges', d.old.edges, d.new.edges),
    row('controls (all screens)', d.old.controls, d.new.controls),
    row('mean complexity score', d.old.meanScore, d.new.meanScore),
    row('heavy screens', d.old.heavyScreens, d.new.heavyScreens),
    row('dead ends', d.old.deadEnds, d.new.deadEnds),
    row('contrast failures', contrastCell(d.old), contrastCell(d.new)),
    '',
  );

  const list = (h: string, xs: string[]): void => {
    if (!xs.length) return;
    L.push(`### ${h} (${xs.length})`, '', ...xs.slice(0, max).map((x) => `- ${x}`), ...(xs.length > max ? [`- … ${xs.length - max} more (see diff.json)`] : []), '');
  };
  const table = (h: string, cols: string[], rows: string[][]): void => {
    if (!rows.length) return;
    L.push(`### ${h} (${rows.length})`, '', `| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`);
    for (const r of rows.slice(0, max)) L.push(`| ${r.join(' | ')} |`);
    if (rows.length > max) L.push(`| … ${rows.length - max} more (see diff.json) |${cols.slice(1).map(() => ' |').join('')}`);
    L.push('');
  };
  const screen = (s: { route: string; title: string }): string => `${code(s.route)} ${md(s.title)}`;

  if (d.coverage.length) {
    const miss = d.coverage.filter((c) => !c.reached);
    list(`Expected routes: ${d.coverage.length - miss.length}/${d.coverage.length} reached`, d.coverage.map((c) => `${c.reached ? '✓' : '✗ **missing**'} ${code(c.pattern)}`));
  }
  const scoreCell = (c: ScreenChange): string => (c.score ? `${c.score.old} → ${c.score.new} (${signed(c.score.delta)})` : '—');
  const ctlCell = (c: ScreenChange): string => `${c.controls.old} → ${c.controls.new} (${signed(c.controls.delta)})`;
  table('More complex', ['screen', 'score', 'controls'], d.complexityUp.map((c) => [screen(c), scoreCell(c), ctlCell(c)]));
  table('Simpler', ['screen', 'score', 'controls'], d.complexityDown.map((c) => [screen(c), scoreCell(c), ctlCell(c)]));

  const fs = (x: FlowSide | null): string => (!x ? 'absent' : x.found ? `${x.steps} steps, ${x.clicks} clicks, ${x.screens} screens` : 'not found');
  const changed = d.flows.filter((f) => f.change !== 'same');
  table('Main flows', ['flow', 'last', 'this release', 'change'], changed.map((f) => [md(f.name), fs(f.old), fs(f.new), f.stepsDelta !== null ? `${f.change} (${signed(f.stepsDelta)} steps)` : f.change]));
  if (d.flows.length && !changed.length) L.push(`Main flows: all ${d.flows.length} unchanged.`, '');

  const targets = (c: ContrastChange): string => (c.newTargets.length ? c.newTargets.slice(0, 3).map(code).join(', ') + (c.newTargets.length > 3 ? ' …' : '') : '—');
  table('New contrast failures', ['screen', 'theme', 'failing elements', 'new elements'], d.contrastNew.map((c) => [screen(c), md(c.theme), c.old === null ? `${c.new} (new screen)` : `${c.old} → ${c.new}`, targets(c)]));
  table('Contrast fixed', ['screen', 'theme', 'failing elements'], d.contrastFixed.map((c) => [screen(c), md(c.theme), `${c.old} → ${c.new}`]));

  const sb = (s: ScreenBrief): string => `${screen(s)}: ${s.controls} controls${s.score !== null ? `, score ${s.score}` : ''}`;
  list('Screens added', d.screensAdded.map(sb));
  list('Screens removed', d.screensRemoved.map(sb));
  list('Routes added', d.routesAdded.map(code));
  list('Routes removed', d.routesRemoved.map(code));
  list('New risky controls (mapped, not pressed)', d.riskyAdded.map((r) => `${code(r.fromRoute)}: ${md(r.label)} (${r.risk})`));
  const eb = (e: EdgeBrief): string => `${code(e.fromRoute)}: ${e.type} ${md(e.label)}`;
  list('Actions added on existing screens', d.edgesAdded.map(eb));
  list('Actions removed from existing screens', d.edgesRemoved.map(eb));
  list('Actions that now lead elsewhere', d.edgesRetargeted.map((e) => `${eb(e)} (${e.oldTo ?? 'nowhere'} → ${e.to ?? 'nowhere'})`));
  list('New dead ends', d.deadEndsAdded.map(screen));
  list('Dead ends gone', d.deadEndsRemoved.map(screen));
  pixelsMarkdown(d, L, table, screen);
  if (isEmpty(d)) L.push('No changes.', '');
  return L.join('\n');
}

/** The "Looks different" section: pixel change from the stored screenshots. Report only, never a gate. */
function pixelsMarkdown(
  d: GraphDiff,
  L: string[],
  table: (h: string, cols: string[], rows: string[][]) => void,
  screen: (s: { route: string; title: string }) => string,
): void {
  const p = d.pixels;
  if (!p) return;
  const scope = p.scope === 'all' ? 'every screen in both snapshots' : 'the screens listed as more complex or simpler';
  if (p.notComparable) {
    L.push(`### Looks different`, '', `Screenshots not comparable: ${md(p.notComparable)}. No screen is counted as changed.`, '');
    return;
  }
  const diff = looksDifferent(d);
  const rest = p.screens.filter((s) => s.status === 'not-comparable' || s.status === 'no-image');
  const same = p.screens.filter((s) => s.status === 'same').length;
  if (!p.screens.length) {
    L.push(`Looks different: no screens to compare (${scope}).`, '');
    return;
  }
  const cell = (s: PixelScreen): string => (s.status === 'resized' ? `resized (${md(s.note ?? '')})` : `${s.percent}% (${s.changedPixels} px)`);
  table('Looks different', ['screen', 'changed pixels', 'diff image'], diff.map((s) => [screen(s), cell(s), s.diffImage ? code(s.diffImage) : '—']));
  if (diff.length || rest.length) L.push(`Pixels compared on ${scope}: ${diff.length} look different, ${same} the same. Not in the score and not a gate.`, '');
  else L.push(`Looks different: none (${same} compared on ${scope}).`, '');
  table('Screenshots not compared', ['screen', 'why'], rest.map((s) => [screen(s), md(s.note ?? s.status)]));
}
