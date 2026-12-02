// D10 depth semantics (depth-semantics-best-first). Under best-first order a state can be found by a
// long path before a short one, so State.depth is the minimum number of hops from the start found so
// far over traversable edges, not the depth of its first discovery. When the crawler records a
// traversable edge from -> to that is a shorter way in, relaxDepths lowers `to` and every state the
// lowering reaches through known traversable edges. The crawler re-keys the queued ones. It never
// touches parent/via (the first discovery path, which is known to replay), explored or depthCapped.
//
// R2 (determinism): the relaxation is a FIFO breadth-first walk over insertion-ordered adjacency
// arrays, so the same edges in the same order give the same depths and the same returned order.
//
// Pure module: no Playwright, node:sqlite or path resolution.
// The traversable rule is src/measure/graph.ts's isTraversable(), the only definition (planner
// decision A): `to !== null` and the note is null, 'inferred-from-href' or 'new-tab'; `activated` is
// not required. Re-exported here so the crawler and the levels graph can never disagree on it.
export { isTraversable } from '../measure/graph.ts';
import type { BudgetConfig } from '../config.ts';
import type { CrawlMode } from '../model.ts';

/**
 * The replay-chain limit reach() enforces. `bounded` keeps the old guard, maxDepth + 2, as a floor:
 * a bounded crawl replays every chain it replayed before replayChainLimit existed (parent/via chains
 * are at most maxDepth long there), so bounded output is unchanged even with maxDepth >= 9. Other
 * modes, where maxDepth is only a priority penalty, use replayChainLimit alone.
 */
export function effectiveReplayChainLimit(mode: CrawlMode, budget: Pick<BudgetConfig, 'replayChainLimit' | 'maxDepth'>): number {
  return mode === 'bounded' ? Math.max(budget.replayChainLimit, budget.maxDepth + 2) : budget.replayChainLimit;
}

/** Adds `to` to `from`'s traversable successors, once, keeping first-recorded order. */
export function addTraversable(adj: Map<string, string[]>, from: string, to: string): void {
  const out = adj.get(from);
  if (!out) adj.set(from, [to]);
  else if (!out.includes(to)) out.push(to);
}

/**
 * Called after the traversable edge from -> to is recorded (and added to `adj`). When
 * `from.depth + 1 < to.depth`, lowers `to` to `from.depth + 1` and propagates the decrease through
 * `adj` (unit weights, FIFO, so each state falls at most once per call and lands on its final value).
 * Mutates the `depth` of the states in `states`. Returns the ids whose depth fell, in the order they
 * fell; [] when the edge is no shorter way in or either end is unknown.
 */
export function relaxDepths(states: Map<string, { depth: number }>, adj: Map<string, string[]>, from: string, to: string): string[] {
  const f = states.get(from);
  const t = states.get(to);
  if (!f || !t || f.depth + 1 >= t.depth) return [];
  t.depth = f.depth + 1;
  const changed = [to];
  const seen = new Set(changed);
  const queue = [to];
  for (let i = 0; i < queue.length; i++) {
    const d = states.get(queue[i])!.depth + 1;
    for (const v of adj.get(queue[i]) ?? []) {
      const s = states.get(v);
      if (!s || d >= s.depth) continue;
      s.depth = d;
      queue.push(v);
      if (!seen.has(v)) {
        seen.add(v);
        changed.push(v);
      }
    }
  }
  return changed;
}
