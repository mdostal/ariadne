import type { Finding, JudgedState, Judgement, RunQuality } from "../../src/quality/viewer-types.ts";

export const NOT_CHECKED = "Not checked: run `ariadne check`";
export const NOT_JUDGED = "Not judged";

export function judgedReason(state: JudgedState): string {
  if (state.reason === "representative") return "Representative of its screen";
  if (state.reason === "random") return "Random sample";
  return `Flagged by code${state.flags.length ? ` · ${state.flags.join(", ")}` : ""}`;
}

export function skippedReason(judgement: Judgement, stateId: string): string {
  const skipped = judgement.notJudged.find((entry) => entry.state === stateId);
  switch (skipped?.reason) {
    case "same-screen": return `Same screen as ${skipped.detail || "the representative state"}`;
    case "same-image": return `Same image as ${skipped.detail || "another state"}`;
    case "decided-by-code": return "Decided by code";
    case "not-sampled": return "Not in the sample";
    default: return skipped?.detail || "No reason recorded";
  }
}

export type FindingCounts = Record<Finding["class"], number>;
export const emptyFindingCounts = (): FindingCounts => ({ decisive: 0, "judge-confirms": 0 });

export function findingsByState(findings: readonly Finding[]) {
  const perState = new Map<string, { counts: FindingCounts; checks: Set<string> }>();
  for (const finding of findings) {
    let entry = perState.get(finding.state);
    if (!entry) {
      entry = { counts: emptyFindingCounts(), checks: new Set() };
      perState.set(finding.state, entry);
    }
    entry.counts[finding.class]++;
    entry.checks.add(finding.check);
  }
  return perState;
}

export type QualitySession = Pick<Judgement, "sessionId" | "model" | "date" | "spend" | "images">;

export interface QualityMember {
  id: string | null;
  name: string;
  quality: RunQuality | null;
}

export function summarizeQuality(members: readonly QualityMember[]) {
  const checks = new Map<string, FindingCounts>();
  const screens = new Map<string, FindingCounts>();
  const undecided = new Map<string, number>();
  let checked = 0;
  let randomTiles = 0;
  let misses = 0;
  let paired = 0;
  const judged: { member: QualityMember; judgement: Judgement }[] = [];
  const missedStates: { member: QualityMember; state: JudgedState }[] = [];
  for (const member of members) {
    const findings = member.quality?.findings;
    const judgement = member.quality?.judgement;
    const flagged = new Set<string>();
    if (findings?.status === "available") {
      checked++;
      for (const f of findings.data.findings) {
        for (const [counts, key] of [[checks, f.check], [screens, f.path]] as const) {
          const entry = counts.get(key) ?? emptyFindingCounts();
          entry[f.class]++;
          counts.set(key, entry);
        }
        if (f.class === "judge-confirms") flagged.add(f.state);
      }
      for (const entry of findings.data.undecided) {
        undecided.set(entry.fact, (undecided.get(entry.fact) ?? 0) + entry.count);
      }
    }
    if (judgement?.status !== "available") continue;
    judged.push({ member, judgement: judgement.data });
    if (findings?.status !== "available") continue;
    paired++;
    for (const state of judgement.data.states) {
      if (state.reason !== "random") continue;
      randomTiles += state.tiles.length;
      if (!flagged.has(state.state) && state.flags.length === 0 &&
          state.tiles.some((tile) => tile.counted.some((finding) => finding.severity === "blocker" || finding.severity === "major"))) {
        misses++;
        missedStates.push({ member, state });
      }
    }
  }
  const total = (counts: FindingCounts) => counts.decisive + counts["judge-confirms"];
  // Each member's judged.json holds that member's share of its session's spend and images, so a session
  // that judged several members is the sum of their files.
  const sessions = new Map<string, QualitySession>();
  for (const { judgement } of judged) {
    const { sessionId, model, date, spend, images } = judgement;
    const seen = sessions.get(sessionId);
    sessions.set(sessionId, { sessionId, model, date, spend: spend + (seen?.spend ?? 0), images: images + (seen?.images ?? 0) });
  }
  return {
    sessions: [...sessions.values()], checked, checks: [...checks].sort(([a], [b]) => a.localeCompare(b)),
    screens: [...screens].sort(([a, ac], [b, bc]) => total(bc) - total(ac) || a.localeCompare(b)),
    undecided: [...undecided].sort(([a], [b]) => a.localeCompare(b)),
    judged, misses, randomTiles, paired, missedStates,
  };
}
