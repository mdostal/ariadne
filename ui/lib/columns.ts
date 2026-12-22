// The column model of the States table and its ColumnPicker (G1 brief, rule (b)): leaves grouped by
// family from the leaf registry, the presets, the `cols` URL value, and the limit of 7 information
// groups. Pure: no reads, no React, no server-only code, so the server page and the client picker
// share it, and test/ui-states-columns.test.ts checks it directly.
//
// An information group is the State group (route, title, coverage; always shown), one family with at
// least one visible column, or the Scores group (family scores and complexity). At most 7 show.

import { ENGINE_B_COLUMN, ENGINE_B_COLUMN_LABEL } from "./flows-view";

export const MAX_GROUPS = 7;
/** The visible text when every control that would add a group is disabled (rule (b), fixed wording). */
export const GROUP_LIMIT_TEXT = "7 groups shown. Remove a group to add another.";
/** The reason the Flows preset is disabled outside the Flows table (rule (b), fixed wording). */
export const FLOWS_PRESET_REASON = "Flows columns are per flow: open the Flows table";
/** The reason the state presets are disabled on the Flows table (ui-flows; the mirror of FLOWS_PRESET_REASON). */
export const STATE_PRESET_REASON = "State columns are per state: open the States table";

/** The two columns of the Scores group, as they appear in `cols`. */
export const SCORE_COLUMNS = ["families", "complexity"] as const;
export type ScoreColumn = (typeof SCORE_COLUMNS)[number];

export interface ColumnLeaf {
  /** The leaf id, e.g. "items.controls". */
  id: string;
  family: string;
  /** The leaf's name without its family, e.g. "controls". */
  label: string;
  unit: string;
  /** A short note the picker shows after the label (the engine B column: what it is and is not). */
  note?: string;
}
export interface ColumnFamily {
  id: string;
  /** "Items", "Groupings", ... */
  label: string;
  leaves: ColumnLeaf[];
}

/** What the table shows: leaf ids (in registry order) and the two Scores columns. */
export interface Selection {
  leaves: string[];
  families: boolean;
  complexity: boolean;
}

export type PresetId = "overview" | "items" | "structure" | "flows";
export interface Preset {
  id: PresetId;
  label: string;
  /** null: not applicable here (Flows on the States table); `reason` says why. */
  selection: Selection | null;
  reason: string | null;
}

const capitalised = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The leaves of one level of a registry (state by default; 'flow' on the Flows table), grouped by family in registry order. */
export function familiesOf(
  leaves: readonly { id: string; family: string; level: string; unit: string }[], level: "state" | "flow" = "state",
): ColumnFamily[] {
  const out: ColumnFamily[] = [];
  for (const l of leaves) {
    if (l.level !== level) continue;
    let f = out.find((x) => x.id === l.family);
    if (!f) out.push((f = { id: l.family, label: capitalised(l.family), leaves: [] }));
    f.leaves.push({ id: l.id, family: l.family, label: l.id.slice(l.id.indexOf(".") + 1), unit: l.unit });
  }
  return out;
}

const familyOfLeaf = (families: readonly ColumnFamily[], leafId: string): ColumnFamily | undefined =>
  families.find((f) => f.leaves.some((l) => l.id === leafId));

/** How many information groups `sel` shows: State, each family with a visible leaf, and Scores. */
export function groupCount(sel: Selection, families: readonly ColumnFamily[]): number {
  const shown = families.filter((f) => f.leaves.some((l) => sel.leaves.includes(l.id))).length;
  return 1 + shown + (sel.families || sel.complexity ? 1 : 0);
}

/** Whether ticking leaf `leafId` keeps `sel` within 7 groups (its family already shows, or there is room). */
export function canAddLeaf(sel: Selection, families: readonly ColumnFamily[], leafId: string): boolean {
  if (sel.leaves.includes(leafId)) return true;
  const fam = familyOfLeaf(families, leafId);
  if (!fam) return false;
  if (fam.leaves.some((l) => sel.leaves.includes(l.id))) return true;
  return groupCount(sel, families) < MAX_GROUPS;
}

/** Whether ticking a Scores column keeps `sel` within 7 groups. */
export function canAddScores(sel: Selection, families: readonly ColumnFamily[]): boolean {
  return sel.families || sel.complexity || groupCount(sel, families) < MAX_GROUPS;
}

/**
 * `sel` with known leaves only, in registry order, and at most 7 groups: State and Scores first, then
 * families in registry order until the limit; leaves of the families past it are dropped.
 */
export function clampSelection(sel: Selection, families: readonly ColumnFamily[]): Selection {
  const wanted = new Set(sel.leaves);
  let groups = 1 + (sel.families || sel.complexity ? 1 : 0);
  const leaves: string[] = [];
  for (const f of families) {
    const picked = f.leaves.filter((l) => wanted.has(l.id)).map((l) => l.id);
    if (picked.length === 0) continue;
    if (groups >= MAX_GROUPS) break;
    groups += 1;
    leaves.push(...picked);
  }
  return { leaves, families: sel.families, complexity: sel.complexity };
}

/** The `cols` URL value of `sel`: leaf ids, then "families" and "complexity", comma-separated. */
export function serializeCols(sel: Selection): string {
  return [...sel.leaves, ...(sel.families ? ["families"] : []), ...(sel.complexity ? ["complexity"] : [])].join(",");
}

/**
 * The selection a `cols` URL value asks for, clamped (clampSelection); null when there is no value, so
 * the caller applies the default preset. Unknown tokens are ignored; nothing in the value is echoed.
 */
export function parseCols(raw: unknown, families: readonly ColumnFamily[]): Selection | null {
  if (typeof raw !== "string") return null;
  const tokens = new Set(raw.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 200));
  return clampSelection(
    { leaves: [...tokens], families: tokens.has("families"), complexity: tokens.has("complexity") },
    families,
  );
}

const OVERVIEW_LEAVES = ["items.controls", "items.actions", "items.inputs", "items.links", "groupings.clusters", "groupings.landmarks"];
const STRUCTURE_FAMILIES = ["groupings", "levels", "connectivity"];

/** The four presets (rule (b)), with their registered leaves; Flows is listed, disabled, with its reason. */
export function presetsFor(families: readonly ColumnFamily[]): Preset[] {
  const all = families.flatMap((f) => f.leaves.map((l) => l.id));
  const withScores = (leaves: string[]): Selection =>
    clampSelection({ leaves: all.filter((id) => leaves.includes(id)), families: true, complexity: true }, families);
  const ofFamilies = (ids: string[]): string[] => families.filter((f) => ids.includes(f.id)).flatMap((f) => f.leaves.map((l) => l.id));
  return [
    { id: "overview", label: "Overview", selection: withScores(OVERVIEW_LEAVES), reason: null },
    { id: "items", label: "Items", selection: withScores(ofFamilies(["items"])), reason: null },
    { id: "structure", label: "Structure", selection: withScores(ofFamilies(STRUCTURE_FAMILIES)), reason: null },
    { id: "flows", label: "Flows", selection: null, reason: FLOWS_PRESET_REASON },
  ];
}

/** The Flows preset's leaves (rule (b)): status is always in a member's group; the other path.* leaves are optional. */
export const FLOWS_PRESET_LEAVES = ["path.steps", "path.clicks", "path.typing", "path.seconds"];

/**
 * The four presets on the Flows table (ui-flows), over the flow-level families: Flows applies (and is
 * the default), the three state presets are listed disabled with their reason.
 */
export function flowPresetsFor(families: readonly ColumnFamily[]): Preset[] {
  const all = families.flatMap((f) => f.leaves.map((l) => l.id));
  const flows = clampSelection({ leaves: all.filter((id) => FLOWS_PRESET_LEAVES.includes(id)), families: true, complexity: true }, families);
  return [
    { id: "flows", label: "Flows", selection: flows, reason: null },
    { id: "overview", label: "Overview", selection: null, reason: STATE_PRESET_REASON },
    { id: "items", label: "Items", selection: null, reason: STATE_PRESET_REASON },
    { id: "structure", label: "Structure", selection: null, reason: STATE_PRESET_REASON },
  ];
}

/** The picker's note on the engine B column (D12): it is not a leaf and not a second model. */
export const ENGINE_B_COLUMN_NOTE = "engine B's total: a check on engine A's constants, not a leaf (no score)";

/**
 * The flow-level families with the Flows table's optional engine B column (ui-engine-ab, view 10c)
 * appended to the Path family, so it is picked, clamped, serialised and sorted like a path.* column.
 * It is in no preset's default selection (rule (b): "B seconds" is optional under Flows). A copy:
 * `families` is not changed. Without a Path family there is nothing to add it to.
 */
export function withEngineBColumn(families: readonly ColumnFamily[]): ColumnFamily[] {
  return families.map((f) =>
    f.id !== "path"
      ? f
      : { ...f, leaves: [...f.leaves, { id: ENGINE_B_COLUMN, family: "path", label: ENGINE_B_COLUMN_LABEL, unit: "relative/predicted", note: ENGINE_B_COLUMN_NOTE }] });
}

/**
 * The information groups of the Flows table (rule (b)): the Flow identity group, one group per
 * viewport member shown (each holds the same columns), and Scores when a Scores column is on.
 */
export function memberGroupCount(sel: Pick<Selection, "families" | "complexity">, members: number): number {
  return 1 + members + (sel.families || sel.complexity ? 1 : 0);
}

export function sameSelection(a: Selection, b: Selection): boolean {
  return a.families === b.families && a.complexity === b.complexity && a.leaves.length === b.leaves.length
    && a.leaves.every((id, i) => b.leaves[i] === id);
}

/** The preset `sel` equals, or null when it was edited. */
export function presetOf(sel: Selection, presets: readonly Preset[]): PresetId | null {
  return presets.find((p) => p.selection !== null && sameSelection(p.selection, sel))?.id ?? null;
}

/**
 * How many state rows one States table page renders (t-049, story perf-states-pagination). It is the row
 * count behind C11's `@one-page` reference in docs/ui-quality/perf-baseline.md (the 10x set, 200 states),
 * so the budget compares one page with one page.
 */
export const STATES_PAGE_SIZE = 200;

/**
 * The page a `page` URL value asks for: a positive whole number of at most 6 digits, else 1 (no value,
 * zero, a sign, a fraction, text). Not clamped to the last page here: pageSlice does that once the row
 * count is known. Nothing in the value is echoed.
 */
export function parsePage(raw: unknown): number {
  if (typeof raw !== "string" || !/^\d{1,6}$/.test(raw)) return 1;
  const n = Number(raw);
  return n >= 1 ? n : 1;
}

/** One page of `total` rows: the page clamped to 1..pages, and the slice bounds [start, end). */
export interface PageSlice {
  page: number;
  pages: number;
  start: number;
  end: number;
}

/** The page `wanted` of `total` rows at `size` per page, clamped to the last page (at least one page). */
export function pageSlice(wanted: number, total: number, size: number = STATES_PAGE_SIZE): PageSlice {
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(wanted) || 1), pages);
  const start = (page - 1) * size;
  return { page, pages, start, end: Math.min(start + size, total) };
}
