// The change since the previous crawl (pass 2 graft 5), only where the UI already has the numbers:
// listCrawlSets() (the Sets list's own read) gives every readable set's target, role, createdAt and its
// members' SnapshotSummary (states, edges). The previous crawl of a set is the newest readable set of
// the same target and role created before it; of a member, that set's member with the same viewport
// name. Nothing new is read, nothing is computed beyond a subtraction, and no previous crawl means no
// change is claimed. Flow and quality deltas would need another set's scores and findings: not done.
import { listCrawlSets, type CrawlSetSummary } from "./read";
import { formatTime } from "./format";
import type { Previous } from "./verdicts";

function sets(): CrawlSetSummary[] {
  try {
    return listCrawlSets().filter((s): s is CrawlSetSummary => s.readable);
  } catch {
    return [];
  }
}

/** The newest readable set of the same target and role created before `setId`, or null. */
export function previousSet(setId: string): CrawlSetSummary | null {
  const all = sets();
  const me = all.find((s) => s.id === setId);
  if (!me) return null;
  const t = Date.parse(me.createdAt);
  const earlier = all
    .filter((s) => s.id !== me.id && s.target === me.target && s.role === me.role && Date.parse(s.createdAt) < t)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return earlier[0] ?? null;
}

/** The previous crawl's total states over its readable members. */
export function previousSetStates(setId: string): Previous | null {
  const p = previousSet(setId);
  if (!p || p.members.length === 0) return null;
  return { when: formatTime(p.createdAt), value: p.members.reduce((n, m) => n + m.states, 0) };
}

/** The previous crawl of one member (same viewport name): its states and edges, or null. */
export function previousMember(setId: string, viewportName: string): { states: Previous; edges: Previous } | null {
  const p = previousSet(setId);
  const m = p?.members.find((x) => x.viewportName === viewportName);
  if (!p || !m) return null;
  const when = formatTime(p.createdAt);
  return { states: { when, value: m.states }, edges: { when, value: m.edges } };
}
