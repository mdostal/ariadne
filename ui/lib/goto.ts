// The Go to box's entries and its matching (pass 1 graft 1). Client-safe: no node imports. The entries
// come from GET /api/goto; matching is plain text, every word of the query in the label, the detail or
// the group, in any order and any case.

export interface GoToEntry {
  group: "Pages" | "Crawl sets" | "Set sections" | "Members" | "Targets" | "Jobs";
  label: string;
  detail: string;
  href: string;
}

/** The most entries one group shows at a time. */
export const PER_GROUP = 6;

/** The entries that match `query`, grouped in the order they came, at most PER_GROUP per group. With no query: the pages and the newest sets. */
export function matchGoTo(entries: readonly GoToEntry[], query: string): { group: GoToEntry["group"]; entries: GoToEntry[] }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (e: GoToEntry): boolean => {
    if (words.length === 0) return e.group === "Pages" || e.group === "Crawl sets";
    const text = `${e.label} ${e.detail} ${e.group}`.toLowerCase();
    return words.every((w) => text.includes(w));
  };
  const out: { group: GoToEntry["group"]; entries: GoToEntry[] }[] = [];
  for (const e of entries) {
    if (!hit(e)) continue;
    let g = out.find((x) => x.group === e.group);
    if (!g) out.push((g = { group: e.group, entries: [] }));
    if (g.entries.length < PER_GROUP) g.entries.push(e);
  }
  return out;
}
