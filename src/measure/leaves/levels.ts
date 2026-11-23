// Levels family leaves (scope 'whole'): how many steps a screen sits from the start. Raw values only;
// scoring happens at read time (src/measure/tree.ts). Catalogue: docs/measure.md "Levels".
//
// levels.minSteps is the recomputed shortest path over the traversable graph (Levels, the scored
// value); levels.discoveryDepth is State.depth, the BFS depth at first discovery under budget caps
// (informational, never averaged). See .pHive/CONTEXT.md "Depth vs Levels".
import { bfs, naValue, okValue, startState, type StructuralContext, type StructuralValues } from '../graph.ts';

/**
 * Fewest traversable steps from the start state to each node (index = TraversableGraph node), -1
 * when unreachable; null when the snapshot has no start state. One BFS: O(V + E).
 */
export function minStepsFromStart(ctx: Pick<StructuralContext, 'graph' | 'tg' | 'simple'>): Int32Array | null {
  const start = startState(ctx.graph);
  const source = start ? ctx.tg.index.get(start.id) : undefined;
  return source === undefined ? null : bfs(ctx.simple, source);
}

/**
 * levels.shareAtLevelK: (# reachable states with minSteps >= k) / (# reachable states), in [0, 1];
 * null when no state is reachable (no start state). The start itself is reachable at 0.
 */
export function shareAtLevelK(minSteps: ArrayLike<number> | null, k: number): number | null {
  if (minSteps === null) return null;
  let reachable = 0;
  let deep = 0;
  for (let i = 0; i < minSteps.length; i++) {
    if (minSteps[i] < 0) continue;
    reachable++;
    if (minSteps[i] >= k) deep++;
  }
  return reachable === 0 ? null : deep / reachable;
}

/**
 * The Levels family over one snapshot. Every value carries graphCoverage (they depend on the whole
 * graph). A state with no traversable path from the start has minSteps 'n/a'.
 */
export function measureLevels(ctx: StructuralContext): StructuralValues {
  const { graph, tg, graphCov } = ctx;
  const dist = minStepsFromStart(ctx);
  const states: StructuralValues['states'] = {};
  for (const st of graph.states) {
    const i = tg.index.get(st.id)!;
    const d = dist === null ? -1 : dist[i];
    states[st.id] = {
      'levels.minSteps': d >= 0 ? okValue(d, graphCov) : naValue(graphCov),
      'levels.discoveryDepth': okValue(st.depth, graphCov),
    };
  }
  const share = shareAtLevelK(dist, ctx.levelsK);
  return { states, app: { 'levels.shareAtLevelK': share === null ? naValue(graphCov) : okValue(share, graphCov) } };
}
