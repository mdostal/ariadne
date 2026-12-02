// What one raw-leaf cell shows (G1 brief rules (a) and (c)), shared by the States table
// (ui-states-table) and Viewport compare (ui-viewport-compare): a subject's leaves by leaf id at a
// scope, and a leaf's value or the designed words for its absence. Pure: type-only imports, no reads,
// no React. Nothing here computes a score or a quantile; the values come from loadScores.
import type { LeafDef, ScoredLeaf, ScoredSubject } from "@/lib/read";
import type { Scope } from "@/lib/score-words";

export type LeafCell = { kind: "value"; value: number; leaf: ScoredLeaf } | { kind: "none"; words: string };

/** A subject's state-level leaves by leaf id (`items.controls`), the exact scope preferred over a 'whole' value. */
export function leavesOf(subject: ScoredSubject | null, scope: Scope): Map<string, ScoredLeaf> {
  const m = new Map<string, ScoredLeaf>();
  for (const f of subject?.families ?? []) {
    for (const l of f.leaves) {
      if (typeof l.id !== "string" || !l.id.endsWith("@state")) continue;
      const id = l.id.slice(0, -"@state".length);
      const prev = m.get(id);
      if (!prev || (prev.scope === "whole" && l.scope === scope)) m.set(id, l);
    }
  }
  return m;
}

/** A flow subject's flow-level leaves by leaf id (`path.steps`), for the Flows table (ui-flows). */
export function flowLeavesOf(subject: ScoredSubject | null | undefined): Map<string, ScoredLeaf> {
  const m = new Map<string, ScoredLeaf>();
  for (const f of subject?.families ?? []) {
    for (const l of f.leaves) {
      if (typeof l.id === "string" && l.id.endsWith("@flow")) m.set(l.id.slice(0, -"@flow".length), l);
    }
  }
  return m;
}

/**
 * Leaf `leafId` of `leaves` at `scope`: its ok value, or the words for why there is none ("whole page
 * only", "not measured", "n/a (not counted)", "failed").
 */
export function leafCell(leaves: ReadonlyMap<string, ScoredLeaf>, def: LeafDef | undefined, leafId: string, scope: Scope): LeafCell {
  if (def && !def.scopes.includes(scope) && !def.scopes.includes("whole")) return { kind: "none", words: "whole page only" };
  const l = leaves.get(leafId);
  if (!l) return { kind: "none", words: "not measured" };
  if (l.raw?.status === "n/a") return { kind: "none", words: "n/a (not counted)" };
  if (l.raw?.status !== "ok" || typeof l.raw.value !== "number" || !Number.isFinite(l.raw.value)) return { kind: "none", words: "failed" };
  return { kind: "value", value: l.raw.value, leaf: l };
}
