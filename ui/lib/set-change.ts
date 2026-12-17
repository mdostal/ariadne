// A set's change in states since the previous crawl (self-redesign pass 3, graft 4), computed from the
// listing the Sets page already reads. Pure and client-safe: no reads, so the root unit tests can import it.

/** The fields of a readable set row this needs; `change` is filled in. */
export interface ChangeRow {
  target: string;
  role: string;
  createdAt: string;
  states: number;
  when: string;
  change: { delta: number; when: string } | null;
}

/**
 * Sets each row's `change` against its previous crawl: the next older row of the same target and role
 * (`rows` is newest first). A row with no older one keeps `change: null`.
 */
export function markPreviousCrawl(rows: ChangeRow[]): void {
  for (const r of rows) {
    const prev = rows.find((p) => p !== r && p.target === r.target && p.role === r.role && Date.parse(p.createdAt) < Date.parse(r.createdAt));
    if (prev) r.change = { delta: r.states - prev.states, when: prev.when };
  }
}

/** "6 fewer states than the previous crawl (12-01 00:00)", "as many states as …". */
export function changeWords(c: { delta: number; when: string }): string {
  const n = Math.abs(c.delta);
  const what = c.delta === 0 ? "as many states as" : `${n} ${c.delta > 0 ? "more" : "fewer"} ${n === 1 ? "state" : "states"} than`;
  return `${what} the previous crawl (${c.when})`;
}
