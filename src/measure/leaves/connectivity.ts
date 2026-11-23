// Connectivity family leaves (scope 'whole'): how the screens link to each other. Raw values only;
// scoring happens at read time (src/measure/tree.ts). Catalogue and formulas: docs/measure.md
// "Connectivity".
//
// State leaves: outDegree, inDegree, deadEnd, betweenness. App leaves: compactness and stratum
// (R. A. Botafogo, E. Rivlin, B. Shneiderman, "Structural Analysis of Hypertexts: Identifying
// Hierarchies and Useful Metrics", ACM TOIS 10(2), 1992, pp. 142-180).
//
// Cost on a graph of V states and E traversable edges: degrees and dead ends O(V + E); betweenness
// (Brandes) O(V * E); compactness and stratum one BFS per state, O(V * (V + E)), O(V) memory. A
// flayr-sized member (about 120 states, 1,100 edges) is about 130k steps for each: milliseconds.
import type { Edge, RiskKind, State } from '../../model.ts';
import { stateCoverage } from '../coverage.ts';
import { bfs, naValue, okValue, type SimpleGraph, type StructuralContext, type StructuralValues } from '../graph.ts';

/**
 * Risks of a blocked edge that explain a dead end: the crawl chose not to follow a real exit
 * (robots.txt or the excludeRoutes config). Risky controls (destructive, form-submit, ...) are not
 * exits a user takes to move on, so they do not explain one.
 */
export const EXPLAINING_RISKS: ReadonlySet<RiskKind> = new Set<RiskKind>(['robots', 'excluded']);

/**
 * Whether `edge` is an exit the crawl chose not to follow, which explains a dead end (planner
 * decision, AC3 amended in review round 1): a robots or excluded blocked edge, or a to: null
 * `budget:*` edge (budget:max-states, budget:per-route): the crawler reached a new state through it
 * and only the budget kept it out of the graph. None of these is traversable (no target state), so
 * they never count toward outDegree, minSteps, betweenness, compactness or stratum.
 */
export function isExplainedExit(edge: Pick<Edge, 'to' | 'risk' | 'note'>): boolean {
  if (edge.to !== null) return false;
  if (edge.risk !== null && EXPLAINING_RISKS.has(edge.risk)) return true;
  return edge.note !== null && edge.note.startsWith('budget:');
}

/**
 * LeafValue.error on outDegree and deadEnd of a state that looks like a failed reach() (t-034): the
 * crawl logged unreachable states and this explored state has no edge of any kind, so its exits
 * were never tried. It is 'n/a', never a dead end, until the crawler records reach failures.
 */
export const REACH_FAILED_NOTE = 'no edge recorded and the crawl logged unreachable states: reach() may have failed (t-034)';

/**
 * Brandes betweenness on the simple view (unweighted, directed), every ordered pair (s, t) with
 * s != v != t. Normalized like graphology-metrics betweennessCentrality(graph, {normalized: true}):
 * multiplied by 1 / ((n - 1) (n - 2)) when n > 2, raw otherwise. O(V * E) time, O(V + E) memory.
 */
export function betweenness(g: SimpleGraph, normalized = true, tick?: () => void): Float64Array {
  const { n } = g;
  const cb = new Float64Array(n);
  const sigma = new Float64Array(n);
  const dist = new Int32Array(n);
  const delta = new Float64Array(n);
  const order = new Int32Array(n);
  const preds: number[][] = Array.from({ length: n }, () => []);
  for (let s = 0; s < n; s++) {
    tick?.();
    sigma.fill(0);
    dist.fill(-1);
    delta.fill(0);
    for (const p of preds) p.length = 0;
    sigma[s] = 1;
    dist[s] = 0;
    let head = 0;
    let tail = 0;
    order[tail++] = s;
    while (head < tail) {
      const v = order[head++];
      for (const w of g.out[v]) {
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1;
          order[tail++] = w;
        }
        if (dist[w] === dist[v] + 1) {
          sigma[w] += sigma[v];
          preds[w].push(v);
        }
      }
    }
    // BFS order reversed: farthest first.
    for (let k = tail - 1; k >= 0; k--) {
      const w = order[k];
      const coeff = (1 + delta[w]) / sigma[w];
      for (const v of preds[w]) delta[v] += sigma[v] * coeff;
      if (w !== s) cb[w] += delta[w];
    }
  }
  if (normalized && n > 2) {
    const scale = 1 / ((n - 1) * (n - 2));
    for (let i = 0; i < n; i++) cb[i] *= scale;
  }
  return cb;
}

/** Botafogo's distance figures of a graph: compactness, stratum and the per-node prestige. */
export interface BotafogoFigures {
  /** Cp, or null when n <= 1. */
  compactness: number | null;
  /** St, or null when n <= 1. */
  stratum: number | null;
  /** status - contrastatus of each node (index order). */
  prestige: number[];
}

/** Linear absolute prestige (p. 167): n^3 / 4 for even n, (n^3 - n) / 4 for odd n. */
export function linearAbsolutePrestige(n: number): number {
  return n % 2 === 0 ? n ** 3 / 4 : (n ** 3 - n) / 4;
}

/**
 * Compactness and stratum (Botafogo et al. 1992), from one BFS per node over the simple view:
 * - Converted distance (p. 145): C[i][j] = the distance when j is reachable from i, else K. K = n,
 *   the paper's choice (p. 149), which exceeds any finite distance (at most n - 1).
 * - Compactness (pp. 160-161): Cp = (Max - sum_{i != j} C[i][j]) / (Max - Min), Max = (n^2 - n) K,
 *   Min = n^2 - n. 1 when every node links to every other, 0 when no node reaches another.
 * - Stratum (pp. 165-167): on the distance matrix (not the converted one; infinite entries are left
 *   out of the sums), status(i) = sum of the finite d(i, j), contrastatus(j) = sum of the finite
 *   d(i, j), prestige = status - contrastatus, absolute prestige = sum |prestige|, St = absolute
 *   prestige / LAP. 1 on a linear chain, 0 on a cycle or a complete graph.
 */
export function botafogo(g: SimpleGraph, tick?: () => void): BotafogoFigures {
  const { n } = g;
  const status = new Array<number>(n).fill(0);
  const contra = new Array<number>(n).fill(0);
  let converted = 0;
  for (let i = 0; i < n; i++) {
    tick?.();
    const d = bfs(g, i);
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      if (d[j] < 0) {
        converted += n;
        continue;
      }
      converted += d[j];
      status[i] += d[j];
      contra[j] += d[j];
    }
  }
  const prestige = status.map((s, i) => s - contra[i]);
  if (n <= 1) return { compactness: null, stratum: null, prestige };
  const min = n * n - n;
  const max = min * n;
  const absolute = prestige.reduce((a, p) => a + Math.abs(p), 0);
  return { compactness: (max - converted) / (max - min), stratum: absolute / linearAbsolutePrestige(n), prestige };
}

/**
 * connectivity.deadEnd for one state: 'n/a' unless the state is complete (a partial or unexplored
 * state's exits are not all known); on a complete state, 0 when it has a traversable exit to another
 * state (performed or inferred-from-href) or an explained exit (isExplainedExit: a robots/excluded
 * blocked edge or a `budget:*` edge), else 1. Risky blocked edges and `left-app` edges neither count
 * as exits nor explain a dead end.
 */
export function deadEnd(
  state: Pick<State, 'explored' | 'actionsCapped' | 'depthCapped'>, traversableExits: number, outEdges: readonly Edge[],
): number | null {
  if (stateCoverage(state) !== 'complete') return null;
  if (traversableExits > 0) return 0;
  return outEdges.some(isExplainedExit) ? 0 : 1;
}

/**
 * The Connectivity family over one snapshot. outDegree and deadEnd carry the state's coverage;
 * inDegree, betweenness and the app leaves carry graphCoverage.
 * - outDegree / inDegree: distinct neighbour states over traversable edges (a self-loop counts the
 *   state once; parallel edges once). outDegree is 'n/a' on an unexplored state (its exits were
 *   never looked at).
 * - A state that looks like a failed reach() (REACH_FAILED_NOTE) has outDegree and deadEnd 'n/a'.
 */
export function measureConnectivity(ctx: StructuralContext): StructuralValues {
  const { graph, tg, simple, outEdges, graphCov } = ctx;
  const reachFailures = (graph.snapshot.stats?.unreachableStates ?? 0) > 0;
  const bc = betweenness(simple, true, ctx.tick);
  const states: StructuralValues['states'] = {};
  for (const st of graph.states) {
    const i = tg.index.get(st.id)!;
    const cov = stateCoverage(st);
    const out = outEdges.get(st.id) ?? [];
    const suspect = reachFailures && st.explored && out.length === 0;
    const dead = deadEnd(st, simple.out[i].length, out);
    states[st.id] = {
      'connectivity.outDegree': suspect ? naValue(cov, REACH_FAILED_NOTE)
        : cov === 'unexplored' ? naValue(cov) : okValue(tg.outNeighbors[i].length, cov),
      'connectivity.inDegree': okValue(tg.inNeighbors[i].length, graphCov),
      'connectivity.deadEnd': suspect ? naValue(cov, REACH_FAILED_NOTE) : dead === null ? naValue(cov) : okValue(dead, cov),
      'connectivity.betweenness': okValue(bc[i], graphCov),
    };
  }
  const { compactness, stratum } = botafogo(simple, ctx.tick);
  return {
    states,
    app: {
      'connectivity.compactness': compactness === null ? naValue(graphCov) : okValue(compactness, graphCov),
      'connectivity.stratum': stratum === null ? naValue(graphCov) : okValue(stratum, graphCov),
    },
  };
}
