// Diff two snapshots of the same target/role/viewport (PANT-1574): what appeared, what went away,
// and how the screens and flows that exist in both changed. States are matched by signature id
// (the same screen hashes to the same id across runs); routes and flows by name.
import type { Graph, State } from './model.ts';
import type { MeasuresReport } from './measure.ts';

export interface RouteCoverage {
  pattern: string;
  reached: boolean;
  routes: string[];
}

export interface GraphDiff {
  old: { id: string; appVersion: string | null; status: string; states: number; edges: number };
  new: { id: string; appVersion: string | null; status: string; states: number; edges: number };
  /** Set when the two snapshots are not comparable (different target, role or viewport). */
  mismatch: string | null;
  routesAdded: string[];
  routesRemoved: string[];
  statesAdded: { id: string; route: string; title: string }[];
  statesRemoved: { id: string; route: string; title: string }[];
  /** Edges blocked for risk in the new snapshot but not the old one (new risky controls). */
  riskyAdded: { route: string; label: string; risk: string }[];
  /** Screen score changes of at least `minScoreDelta`, for states in both. */
  screens: { id: string; route: string; title: string; old: number; new: number; delta: number }[];
  flows: { name: string; old: { found: boolean; steps: number } | null; new: { found: boolean; steps: number } | null }[];
  /** For each expected route pattern: reached in the new snapshot or not. */
  coverage: RouteCoverage[];
}

const brief = (s: State) => ({ id: s.id, route: s.route, title: s.title });
const sorted = (xs: Iterable<string>) => [...xs].sort();

export function routeCoverage(g: Graph, patterns: string[]): RouteCoverage[] {
  const routes = sorted(new Set(g.states.map((s) => s.route.split('?')[0])));
  return patterns.map((p) => {
    const re = new RegExp(p);
    const hit = routes.filter((r) => re.test(r));
    return { pattern: p, reached: hit.length > 0, routes: hit };
  });
}

export function diffGraphs(
  a: Graph,
  b: Graph,
  opts: { measuresOld?: MeasuresReport | null; measuresNew?: MeasuresReport | null; expectRoutes?: string[]; minScoreDelta?: number } = {},
): GraphDiff {
  const sa = a.snapshot;
  const sb = b.snapshot;
  const mismatch =
    sa.target !== sb.target ? `target ${sa.target} vs ${sb.target}`
    : sa.role !== sb.role ? `role ${sa.role} vs ${sb.role}`
    : sa.viewport.name !== sb.viewport.name ? `viewport ${sa.viewport.name} vs ${sb.viewport.name}`
    : null;
  const ra = new Set(a.states.map((s) => s.route));
  const rb = new Set(b.states.map((s) => s.route));
  const ia = new Map(a.states.map((s) => [s.id, s]));
  const ib = new Map(b.states.map((s) => [s.id, s]));
  const routeOf = (g: Graph, id: string) => g.states.find((s) => s.id === id)?.route ?? '?';
  const riskyKey = (g: Graph, e: Graph['edges'][number]) => `${routeOf(g, e.from)}\u0000${e.label}\u0000${e.risk}`;
  const riskyOld = new Set(a.edges.filter((e) => e.risk && !e.activated).map((e) => riskyKey(a, e)));
  const riskyAdded = new Map<string, { route: string; label: string; risk: string }>();
  for (const e of b.edges.filter((e) => e.risk && !e.activated)) {
    const k = riskyKey(b, e);
    if (!riskyOld.has(k)) riskyAdded.set(k, { route: routeOf(b, e.from), label: e.label, risk: e.risk! });
  }

  const minDelta = opts.minScoreDelta ?? 0.5;
  const screens: GraphDiff['screens'] = [];
  if (opts.measuresOld && opts.measuresNew) {
    const mo = new Map(opts.measuresOld.screens.map((s) => [s.stateId, s]));
    for (const s of opts.measuresNew.screens) {
      const o = mo.get(s.stateId);
      if (o && Math.abs(s.score - o.score) >= minDelta) {
        screens.push({ id: s.stateId, route: s.route, title: s.title, old: o.score, new: s.score, delta: Math.round((s.score - o.score) * 10) / 10 });
      }
    }
    screens.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
  }
  const flows: GraphDiff['flows'] = [];
  if (opts.measuresOld || opts.measuresNew) {
    const fo = new Map((opts.measuresOld?.flows ?? []).map((f) => [f.name, f]));
    const fn = new Map((opts.measuresNew?.flows ?? []).map((f) => [f.name, f]));
    for (const name of sorted(new Set([...fo.keys(), ...fn.keys()]))) {
      const o = fo.get(name);
      const n = fn.get(name);
      const v = (f: typeof o) => (f ? { found: f.found, steps: f.steps } : null);
      if (JSON.stringify(v(o)) !== JSON.stringify(v(n))) flows.push({ name, old: v(o), new: v(n) });
    }
  }
  const head = (g: Graph) => ({ id: g.snapshot.id, appVersion: g.snapshot.appVersion, status: g.snapshot.status, states: g.states.length, edges: g.edges.length });
  return {
    old: head(a),
    new: head(b),
    mismatch,
    routesAdded: sorted([...rb].filter((r) => !ra.has(r))),
    routesRemoved: sorted([...ra].filter((r) => !rb.has(r))),
    statesAdded: b.states.filter((s) => !ia.has(s.id)).map(brief),
    statesRemoved: a.states.filter((s) => !ib.has(s.id)).map(brief),
    riskyAdded: [...riskyAdded.values()],
    screens,
    flows,
    coverage: routeCoverage(b, opts.expectRoutes ?? []),
  };
}

/** True when the diff has something a person should look at. */
export function diffIsNotable(d: GraphDiff): boolean {
  return !!d.mismatch || d.routesRemoved.length > 0 || d.riskyAdded.length > 0 || d.coverage.some((c) => !c.reached) || d.flows.some((f) => f.old?.found && !f.new?.found);
}

const md = (s: string) => s.replace(/[|\\`*_[\]<>]/g, (c) => `\\${c}`);

export function diffMarkdown(d: GraphDiff, title = 'Snapshot diff'): string {
  const L: string[] = [`# ${title}`, ''];
  const row = (k: string, o: string | number | null, n: string | number | null) => `| ${k} | ${o ?? '—'} | ${n ?? '—'} |`;
  L.push('| | old | new |', '|---|---|---|');
  L.push(row('snapshot', d.old.id, d.new.id), row('app version', d.old.appVersion, d.new.appVersion), row('status', d.old.status, d.new.status));
  L.push(row('states', d.old.states, d.new.states), row('edges', d.old.edges, d.new.edges), '');
  if (d.mismatch) L.push(`**Not comparable:** ${md(d.mismatch)}.`, '');
  if (d.coverage.length) {
    const miss = d.coverage.filter((c) => !c.reached);
    L.push(`## Expected routes: ${d.coverage.length - miss.length}/${d.coverage.length} reached`, '');
    for (const c of d.coverage) L.push(`- ${c.reached ? '✓' : '✗ **missing**'} \`${c.pattern}\`${c.reached ? `: ${c.routes.slice(0, 5).map((r) => `\`${r}\``).join(', ')}${c.routes.length > 5 ? ' …' : ''}` : ''}`);
    L.push('');
  }
  const list = (h: string, xs: string[]) => {
    if (!xs.length) return;
    L.push(`## ${h} (${xs.length})`, '', ...xs.slice(0, 50).map((x) => `- ${x}`), ...(xs.length > 50 ? [`- … ${xs.length - 50} more`] : []), '');
  };
  list('Routes added', d.routesAdded.map((r) => `\`${r}\``));
  list('Routes removed', d.routesRemoved.map((r) => `\`${r}\``));
  list('New risky controls (mapped, not pressed)', d.riskyAdded.map((r) => `\`${r.route}\`: ${md(r.label)} (${r.risk})`));
  list('Screens added', d.statesAdded.map((s) => `\`${s.route}\` ${md(s.title)} (${s.id})`));
  list('Screens removed', d.statesRemoved.map((s) => `\`${s.route}\` ${md(s.title)} (${s.id})`));
  if (d.screens.length) {
    L.push(`## Screen score changes (${d.screens.length})`, '', '| screen | old | new | Δ |', '|---|---|---|---|');
    for (const s of d.screens.slice(0, 30)) L.push(`| \`${s.route}\` ${md(s.title)} | ${s.old} | ${s.new} | ${s.delta > 0 ? '+' : ''}${s.delta} |`);
    L.push('');
  }
  if (d.flows.length) {
    const f = (x: { found: boolean; steps: number } | null) => (!x ? 'absent' : x.found ? `${x.steps} steps` : 'not found');
    L.push(`## Flow changes (${d.flows.length})`, '', '| flow | old | new |', '|---|---|---|');
    for (const x of d.flows) L.push(`| ${md(x.name)} | ${f(x.old)} | ${f(x.new)} |`);
    L.push('');
  }
  if (!diffIsNotable(d) && !d.routesAdded.length && !d.statesAdded.length && !d.statesRemoved.length && !d.screens.length) L.push('No changes.', '');
  return L.join('\n');
}
