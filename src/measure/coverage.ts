// Coverage (R8, grill H1): how much of each state the crawl explored, from three stored snapshot
// facts only: State.explored, State.actionsCapped and State.depthCapped. The one rule:
//   unexplored = !explored
//   partial    = explored && (actionsCapped > 0 || depthCapped)
//   complete   = explored && actionsCapped == 0 && !depthCapped
// It is defined here and nowhere else: measure (states[id].coverage, app.completenessByFeature,
// scores-set featureCompleteness), features.ts (Feature.coverage), src/read (SnapshotSummary.coverage)
// and the structural leaves (LeafValue.coverage) all call it. Format: docs/measure.md ("Coverage").
//
// Pure and reachable from src/read (through features.ts and src/read/index.ts): it imports types
// only, never node:sqlite, src/store.ts or playwright, and resolves no paths.
import type { State } from '../model.ts';
import type { FeatureId, FeaturesFile } from './features.ts';
import type { Coverage, CoverageCounts } from './scores.ts';

/** The only State fields coverage may read. */
export type CoverageFacts = Pick<State, 'explored' | 'actionsCapped' | 'depthCapped'>;

/** The one coverage rule for one state. Reads explored, actionsCapped and depthCapped, nothing else. */
export function stateCoverage(s: CoverageFacts): Coverage {
  if (!s.explored) return 'unexplored';
  return s.actionsCapped > 0 || s.depthCapped ? 'partial' : 'complete';
}

/** How many of `states` are complete, partial and unexplored; the three sum to the number of states. */
export function coverageCounts(states: Iterable<CoverageFacts>): CoverageCounts {
  const counts: CoverageCounts = { complete: 0, partial: 0, unexplored: 0 };
  for (const s of states) counts[stateCoverage(s)]++;
  return counts;
}

/**
 * The coverage of a whole state list (a graph, or the states a whole-graph, flow or app leaf reads):
 * 'unexplored' when no state is explored, 'complete' when every state is complete, else 'partial'.
 * An empty list (a crawl with no states, a flow that matched none) is 'unexplored': nothing was
 * explored, so it must never read as complete (R8).
 */
export function graphCoverage(states: readonly CoverageFacts[]): Coverage {
  const c = coverageCounts(states);
  if (c.complete === 0 && c.partial === 0) return 'unexplored';
  if (c.partial === 0 && c.unexplored === 0) return 'complete';
  return 'partial';
}

const isList = (v: CoverageFacts | readonly CoverageFacts[]): v is readonly CoverageFacts[] => Array.isArray(v);

/**
 * LeafValue.coverage for a structural leaf: the state's own coverage for a state-scoped leaf (one
 * state), graphCoverage for a whole-graph, flow or app leaf (a state list). Like graphCoverage it
 * takes a list as an array, so telling the two apart reads no State field.
 */
export function leafCoverage(subject: CoverageFacts | readonly CoverageFacts[]): Coverage {
  return isList(subject) ? graphCoverage(subject) : stateCoverage(subject);
}

/**
 * ScoresFile.app.completenessByFeature: per feature of `features` (features.json), the coverage
 * counts of its states in `states` (the graph the features were derived from). A state id the graph
 * does not hold is not counted. Features keep their features.json order.
 */
export function completenessByFeature(
  features: Pick<FeaturesFile, 'features'>,
  states: Iterable<CoverageFacts & Pick<State, 'id'>>,
): Record<FeatureId, CoverageCounts> {
  const byId = new Map<string, CoverageFacts>();
  for (const s of states) byId.set(s.id, s);
  const out: Record<FeatureId, CoverageCounts> = {};
  for (const f of features.features) {
    out[f.id] = coverageCounts(f.states.flatMap((id) => byId.get(id) ?? []));
  }
  return out;
}
