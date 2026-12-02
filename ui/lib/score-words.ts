// The designed words and number formats for scored values (G1 brief, rule (c)), shared by the States
// table (ui-states-table) and the Metric tree panel (ui-metric-tree-panel). Pure: no reads, no React,
// no server-only code. Nothing here computes a score: the numbers come from loadScores (C3/C11).

export type Scope = "fold" | "page";

/** The scope as the UI says it (rule (h)); the ids fold, page and whole appear only as small tags. */
export const SCOPE_LABEL: Record<Scope, string> = { fold: "Above the fold", page: "Whole page" };

/** A family's or complexity's FamilyReason, in the fixed words of rule (c). */
export const REASON_TEXT: Record<string, string> = {
  uncalibrated: "not yet calibrated",
  "failed-leaf": "failed leaf",
  "no-applicable-leaves": "no applicable leaves",
};

/** The words for a family reason; anything unknown reads "not yet calibrated". */
export const reasonText = (reason: string | null | undefined): string => REASON_TEXT[reason ?? ""] ?? "not yet calibrated";

/**
 * Why a subject has no complexity: the single reason its families share when that reason is not
 * 'uncalibrated', and "not yet calibrated" otherwise.
 */
export function complexityReasonText(excluded: readonly { reason: string }[]): string {
  const reasons = [...new Set(excluded.map((e) => e.reason))];
  return reasons.length === 1 && reasons[0] !== "uncalibrated" ? reasonText(reasons[0]) : "not yet calibrated";
}

/**
 * The query string ("" or "?scope=page&curves=...") that carries a view's scope and curves to a State
 * detail link, so opening a state keeps the version and scope the link's view was showing. Defaults
 * ('fold', 'current') are left out. Both values must already be checked against their allowlists
 * (curvesParam, the scope radio values); they are URL-encoded here, never echoed as markup.
 */
export function viewQuery(scope: Scope, curves: string): string {
  const q = new URLSearchParams();
  if (scope !== "fold") q.set("scope", scope);
  if (curves !== "current") q.set("curves", curves);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** A raw value as shown: integers as they are, anything else to two decimals at most. */
export const formatValue = (v: number): string => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));

/** "items.controls" -> "controls". */
export const shortName = (leafId: string): string => leafId.slice(leafId.indexOf(".") + 1);

/** The unit as a value shows it: a count reads as the leaf's name ("9 controls"), anything else as its unit. */
export const unitWord = (leafId: string, unit: string | undefined): string => {
  const u = unit ?? "";
  return u === "count" ? shortName(leafId) : u;
};

/** "Items" from "items". */
export const familyLabel = (family: string): string => (family ? family[0].toUpperCase() + family.slice(1) : family);

/** The text the UI shows for a leaf that failed during measure (rule (c)): designed, never the raw error. */
export const FAILED_LEAF_TEXT = "This leaf could not be measured. Re-measure; if it repeats, check the job log.";
