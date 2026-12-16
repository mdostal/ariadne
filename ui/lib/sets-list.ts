// What the Sets tab (/sets) lists, as plain data a client component can filter (pass 1: A's compact rows
// and target/role filter, B's per-target "earlier sets" fold). Client-safe: it takes the read library's
// listing as an argument and imports only types and display helpers.
import type { CrawlSetListing, CrawlSetSummary } from "./read";
import { formatTime } from "./format";

export interface SetBadgeFlags {
  running: boolean;
  unfinished: boolean;
  stale: boolean;
  notMeasured: boolean;
}

export interface MemberChip {
  name: string;
  /** null while the member is pending (no snapshot yet). */
  coverage: "complete" | "partial" | null;
}

export type SetRow =
  | {
      readable: true;
      id: string;
      target: string;
      role: string;
      createdAt: string;
      when: string;
      mode: string;
      badges: SetBadgeFlags;
      chips: MemberChip[];
      states: number;
      priorities: boolean;
      /** The change in states since the previous crawl of the same target and role (pass 3 graft 4), or null when there is none to compare with. */
      change: { delta: number; when: string } | null;
    }
  | { readable: false; id: string; createdAt: string; when: string };

/** One target's sets, newest first: the latest is the row, the rest fold under "N earlier sets". */
export interface TargetGroup {
  key: string;
  target: string | null;
  rows: SetRow[];
}

/** Groups the listing (newest first) by target, in the order of each target's newest set. An unreadable set is a group of its own. */
export function groupSets(
  listing: readonly CrawlSetListing[],
  badges: (s: CrawlSetSummary) => SetBadgeFlags,
  hasPriorities: (target: string) => boolean,
): TargetGroup[] {
  const groups: TargetGroup[] = [];
  for (const s of listing) {
    if (!s.readable) {
      groups.push({ key: `unreadable:${s.id}`, target: null, rows: [{ readable: false, id: s.id, createdAt: s.createdAt, when: formatTime(s.createdAt) }] });
      continue;
    }
    const row: SetRow = {
      readable: true,
      id: s.id,
      target: s.target,
      role: s.role,
      createdAt: s.createdAt,
      when: formatTime(s.createdAt),
      mode: s.mode,
      badges: badges(s),
      chips: s.viewports.map((v) => {
        const m = s.members.find((x) => x.id === v.snapshotId);
        return { name: v.name, coverage: m ? (m.coverage.partial === 0 && m.coverage.unexplored === 0 ? "complete" : "partial") : null };
      }),
      states: s.members.reduce((n, m) => n + m.states, 0),
      priorities: hasPriorities(s.target),
      change: null,
    };
    const g = groups.find((x) => x.target === s.target);
    if (g) g.rows.push(row);
    else groups.push({ key: `target:${s.target}`, target: s.target, rows: [row] });
  }
  // The previous crawl of a set: the next older readable set of the same target and role (the listing is newest first).
  const readable = groups.flatMap((g) => g.rows).filter((r): r is Extract<SetRow, { readable: true }> => r.readable);
  for (const r of readable) {
    const prev = readable.find((p) => p !== r && p.target === r.target && p.role === r.role && Date.parse(p.createdAt) < Date.parse(r.createdAt));
    if (prev) r.change = { delta: r.states - prev.states, when: prev.when };
  }
  return groups;
}

/** "6 fewer states than the previous crawl (12-01 00:00)", "as many states as …". */
export function changeWords(c: { delta: number; when: string }): string {
  const n = Math.abs(c.delta);
  const what = c.delta === 0 ? "as many states as" : `${n} ${c.delta > 0 ? "more" : "fewer"} ${n === 1 ? "state" : "states"} than`;
  return `${what} the previous crawl (${c.when})`;
}

/** Whether `row` matches every word of `query` in its target or role (any case). An unreadable set matches on its id. */
export function rowMatches(row: SetRow, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = (row.readable ? `${row.target} ${row.role}` : row.id).toLowerCase();
  return words.every((w) => text.includes(w));
}
