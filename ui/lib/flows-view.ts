// The words and formats of the Flows table and Flow detail (G1 brief views 10a and 10b; ui-flows).
// Pure: type-only imports, no reads, no React, no server-only code, so the pages and the root unit test
// (test/read-flows.test.ts) share it. Nothing here computes a score, a quantile or a timing: values,
// operators and the seconds label come from the read library (loadScores, flowQuantiles,
// flowTimingLabel); this file only words and rounds them.
// Types come straight from their src/ modules (erased at build), so the root unit test can import this file.
import type { Operator, PathStep, PathTiming } from "../../src/measure/engines/types.ts";
import type { FlowRecord } from "../../src/measure/scores.ts";

/** How many flow rows one Flows table page renders (flayr measures 114+ flows per member). */
export const FLOWS_PAGE_SIZE = 100;
/** With more members than this, member tabs replace the side-by-side groups (rule (b): 7 groups at most). */
export const MAX_SIDE_BY_SIDE = 5;

export type KindTag = "config" | "joined" | "accepted suggestion" | "auto";
/** Group-by-kind order: declared flows first, auto flows last. */
export const KIND_ORDER: readonly KindTag[] = ["config", "accepted suggestion", "joined", "auto"];

/** A flow's kind tag (rule (j)): an accepted suggestion is a config flow whose id starts with "sugg-". */
export function kindTag(kind: unknown, id: string): KindTag {
  if (kind === "auto" || id.startsWith("auto:")) return "auto";
  if (kind === "joined") return "joined";
  return id.startsWith("sugg-") ? "accepted suggestion" : "config";
}

/** A total or subtotal of relative seconds: rounded to 0.1, always one decimal (design decision). */
export const totalText = (s: number): string => (Math.round(s * 10) / 10).toFixed(1);
/** One operator's relative seconds: rounded to 0.01, always two decimals. */
export const operatorText = (s: number): string => (Math.round(s * 100) / 100).toFixed(2);

/**
 * The Flows table's optional engine B column (ui-engine-ab, view 10c), as it appears in `cols`: engine
 * B's stored seconds (FlowRecord.timings.B.seconds). Not a leaf: no curve, no score, only the "relative"
 * rank flowQuantiles gives it. Its picker label is ENGINE_B_COLUMN_LABEL; its header "B seconds".
 */
export const ENGINE_B_COLUMN = "timings.B";
export const ENGINE_B_COLUMN_LABEL = "B seconds (relative)";

/** The unit a raw path value is shown with in the Flows table. Seconds never read as a bare "s" (rule (c)). */
export function flowUnit(leafId: string, unit: string | undefined): string {
  if (leafId === "path.seconds" || leafId === ENGINE_B_COLUMN) return "relative/predicted";
  return unit ?? "";
}

/** A Flows table column header: "A seconds" for path.seconds (rule (c), view 10a), "B seconds" for engine B (10c), else the leaf's name. */
export const flowColumnLabel = (leafId: string): string =>
  leafId === "path.seconds" ? "A seconds" : leafId === ENGINE_B_COLUMN ? "B seconds" : leafId.slice(leafId.indexOf(".") + 1);

// ---------- mobile-flows-table: cards, the member choice and the sort select (mobile addendum 6.1) ----------

/**
 * The member the phone layout shows: the `member` parameter when it names one of the set's members, else
 * the first in set order (index 0). Read at every member count; at 721 px and wider it changes nothing
 * at five members or fewer.
 */
export function phoneMember(raw: string | undefined, members: number): number {
  if (typeof raw !== "string" || !/^\d{1,6}$/.test(raw) || members < 1) return 0;
  const n = Number(raw);
  return n < members ? n : 0;
}

/**
 * A value's label on a card (.card-label): the column's name as its header writes it, then the unit when
 * it adds anything ("typing · chars"), then the column's relative/score tag. Seconds carry no unit here:
 * the value itself reads "relative/predicted". "B seconds" is always marked "relative" (it is not a leaf).
 */
export function flowCardLabel(leafId: string, unit: string | undefined, tag: "score" | "relative" | null): string {
  if (leafId === ENGINE_B_COLUMN) return "B seconds · relative";
  const name = flowColumnLabel(leafId);
  const parts = [name];
  if (leafId !== "path.seconds" && unit && unit !== name) parts.push(unit);
  if (tag) parts.push(tag);
  return parts.join(" · ");
}
/** The status cell's label on a card; it names the member the card shows. */
export const statusCardLabel = (member: string): string => `Status · ${member}`;
/** The Scores cells' labels on a card. */
export const SCORE_CARD_LABELS = { family: "Scores · Path cost", complexity: "Scores · Complexity" } as const;

/** The sort select's entry for no sort: the rows in the order they were measured. */
export const SORT_NONE_LABEL = "As measured";
/** The words of one sort select entry, from the column's name and the direction. */
export function sortOptionLabel(col: "name" | "kind" | "status" | "value", name: string, dir: "asc" | "desc"): string {
  if (col === "name") return `${name} · ${dir === "asc" ? "A to Z" : "Z to A"}`;
  if (col === "kind") return `${name} · ${dir === "asc" ? "declared first" : "auto first"}`;
  if (col === "status") return `${name} · ${dir === "asc" ? "resolved first" : "not found first"}`;
  return `${name} · ${dir === "asc" ? "low to high" : "high to low"}`;
}

/** The View options summary (mobile addendum 1.7): target · role · member · curves · column preset, one run. */
export const viewOptionsSummary = (parts: readonly string[]): string => parts.filter((p) => p !== "").join(" · ");

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The words for a step's action: 'click button "Invite"', 'type textbox "Email" (22 keys)', ... The control name is crawled text. */
export function actionWords(step: Pick<PathStep, "action" | "control">): string {
  const a = (step.action ?? {}) as { type?: unknown; value?: unknown };
  const type = str(a.type) || "act";
  const c = step.control;
  const target = c ? `${str(c.role) || "control"} "${str(c.name)}"` : "";
  if (type === "type") {
    const n = str(a.value).length;
    return `type${target ? ` ${target}` : ""} (${n} ${n === 1 ? "key" : "keys"})`;
  }
  if (type === "select") return `select "${str(a.value)}"${target ? ` in ${target}` : ""}`;
  if (type === "navigate") return "go to";
  return target ? `${type} ${target}` : type;
}

/** The URL a navigate step goes to (crawled: render it only through CrawledLink), or null. */
export function navigateUrl(step: Pick<PathStep, "action">): string | null {
  const a = (step.action ?? {}) as { type?: unknown; value?: unknown };
  return a.type === "navigate" && typeof a.value === "string" ? a.value : null;
}

/** "Blocked: never pressed (<risk kind>)" for a blocked step (view 10b); the risk kind is the control's, as recorded. */
export function blockedText(step: Pick<PathStep, "control">): string {
  const risk = str(step.control?.risk);
  return `Blocked: never pressed (${risk || "risky"})`;
}

/** The thumbnail's overlay label for a step's control: '<role> "<name>"'. */
export function controlLabel(step: Pick<PathStep, "control">): string {
  const c = step.control;
  return c ? `${str(c.role) || "control"} "${str(c.name)}"` : "";
}

/**
 * Why the whole flows pass failed (scores.json flowsError, path-selection-leaves): a designed class
 * and its sentence. The raw message is never shown; it only picks the class.
 */
export interface FlowsErrorClass {
  cls: "joined-segment" | "graph" | "engine" | "unexpected";
  title: string;
  text: string;
}
export function flowsErrorClass(message: unknown): FlowsErrorClass {
  const m = str(message);
  if (/segment/i.test(m)) {
    return {
      cls: "joined-segment", title: "A joined flow's other crawl set could not be read",
      text: "The flows pass needs the crawl set of every segment of a joined flow; one of them was missing or unreadable, so no flow was measured.",
    };
  }
  if (/graph|state/i.test(m)) {
    return {
      cls: "graph", title: "The snapshot's graph could not be searched",
      text: "Flow resolution stopped on the stored graph, so no flow was measured. State and app values are unaffected.",
    };
  }
  if (/engine|preset|timing/i.test(m)) {
    return {
      cls: "engine", title: "The path-cost engine could not run",
      text: "Paths could not be timed, so no flow was measured. State and app values are unaffected.",
    };
  }
  return {
    cls: "unexpected", title: "Something went wrong in the flows pass",
    text: "An unexpected error stopped the flows pass, so no flow was measured. State and app values are unaffected.",
  };
}

/** What one engine's missing timing on a resolved flow reads (path-selection-leaves' per-flow timing errors): designed, never the raw error. */
export const TIMING_FAILED_TEXT = "Engine A could not time this path. Re-measure; if it repeats, check the measure log.";
// ---------- ui-engine-ab: engine A and engine B side by side (view 10c) ----------

/** What engine B's cells read when the flow has no timings.B (scores written before engine B, or engine B failed on it). */
export const ENGINE_B_MISSING_TEXT = "engine B not measured";
/** The designed reason when scores.json timingErrors records engine B failing on the flow; the raw reason is never shown. */
export const ENGINE_B_FAILED_TEXT = "Engine B could not time this path; engine A is unaffected.";
/** The Difference tile's note (view 10c), fixed wording. */
export const SAME_PATH_TEXT = "same path, two engines";
/** The Difference tile's words when either engine has no timing for the flow. */
export const DIFFERENCE_NEEDS_BOTH_TEXT = "needs both engines' timings";
/**
 * What the comparison does and does not show (docs/decisions.md D12), said once on Flow detail so B − A
 * is not read as a measurement or B as an independent second opinion.
 */
export const ENGINE_B_CAVEAT =
  "Engine B is a check on engine A's constants, not a second model: it walks the same path with Cogulator's fixed operator times, " +
  "has no pointing geometry (every point or touch costs the same, whatever the target's size and distance), and takes engine A's " +
  "scroll counts and choice time. B − A shows how much the constants move the total; it is not a measurement.";
/** The minus sign the difference is written with (U+2212), in its label and before a negative value. */
export const MINUS = "\u2212";

/** The stored timing of engine `engine` when it is usable (finite seconds, an operators array), else null. */
export function engineTiming(rec: { timings?: unknown } | null | undefined, engine: string): PathTiming | null {
  const timings = rec?.timings;
  if (typeof timings !== "object" || timings === null || !Object.hasOwn(timings, engine)) return null;
  const t = (timings as Record<string, unknown>)[engine] as Partial<PathTiming> | null | undefined;
  if (typeof t !== "object" || t === null) return null;
  if (typeof t.seconds !== "number" || !Number.isFinite(t.seconds) || !Array.isArray(t.operators)) return null;
  return t as PathTiming;
}

/**
 * The operators of `timing` whose Operator.step is `step`, in their stored order (each engine's own
 * operators: the two engines are aligned by step only, never operator by operator), or null when there
 * is no timing. An operator with a non-finite seconds is left out.
 */
export function stepOperators(timing: Pick<PathTiming, "operators"> | null, step: number): Operator[] | null {
  if (!timing) return null;
  return timing.operators.filter((o) => o?.step === step && typeof o.seconds === "number" && Number.isFinite(o.seconds));
}

/** A step's subtotal: the sum of its operators' seconds, or null for no operators. */
export const subtotalOf = (ops: readonly Operator[] | null): number | null => (ops && ops.length > 0 ? ops.reduce((n, o) => n + o.seconds, 0) : null);

/**
 * B − A to 0.1 with an explicit sign ("+2.6", "−1.3", "0.0") and B / A to 0.01 ("1.14"), from the two
 * stored totals, as text (no colour scale: view 10c). The ratio is null when A is 0. Null when either
 * total is missing. Rounds what measure stored; computes no timing.
 */
export function engineDifference(a: number | null, b: number | null): { diff: string; ratio: string | null } | null {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  const d = Math.round((b - a) * 10) / 10;
  const diff = d > 0 ? `+${d.toFixed(1)}` : d < 0 ? `${MINUS}${Math.abs(d).toFixed(1)}` : "0.0";
  const ratio = a > 0 ? (Math.round((b / a) * 100) / 100).toFixed(2) : null;
  return { diff, ratio };
}

/** The joined-flow seam band (view 10b), fixed wording. */
export const SEAM_TEXT = "role switch: declared seam, not crawled";
/** A path found in a partial crawl (view 10b). */
export const PARTIAL_PATH_TEXT = "This path was found in a partial crawl; a shorter one may exist.";

/** The role of segment `segment` of joined flow `flowId`, from the measure config the scores were measured with, or null. */
export function segmentRole(flows: unknown, flowId: string, segment: number): string | null {
  if (!Array.isArray(flows)) return null;
  const decl = flows.find((f) => typeof f === "object" && f !== null && (f as { id?: unknown }).id === flowId) as { segments?: unknown } | undefined;
  const seg = Array.isArray(decl?.segments) ? (decl.segments[segment] as { role?: unknown } | undefined) : undefined;
  return typeof seg?.role === "string" ? seg.role : null;
}

/** How many segments joined flow `flowId` declares in the measure config, or null when it declares none. */
export function declaredSegments(flows: unknown, flowId: string): number | null {
  if (!Array.isArray(flows)) return null;
  const decl = flows.find((f) => typeof f === "object" && f !== null && (f as { id?: unknown }).id === flowId) as { segments?: unknown } | undefined;
  return Array.isArray(decl?.segments) && decl.segments.length > 0 ? decl.segments.length : null;
}

/**
 * The segment of every step, made safe to render (scores.json can be damaged): the segment count is the
 * joined flow's declared segment count, else the valid seams + 1, never more than the steps; a step's
 * segment that is not an integer in [0, count) is clamped into it. Nothing here allocates by a stored
 * number: the count is bounded by the steps and the declaration.
 */
export function segmentView(rawSegments: readonly unknown[], seams: unknown, declared: number | null): { count: number; segments: number[] } {
  const steps = rawSegments.length;
  const seamCount = Array.isArray(seams) ? seams.filter((i) => Number.isInteger(i) && (i as number) > 0 && (i as number) < steps).length : 0;
  const count = Math.max(1, Math.min(declared ?? seamCount + 1, Math.max(steps, 1)));
  const segments = rawSegments.map((s) => (typeof s === "number" && Number.isInteger(s) ? Math.min(Math.max(s, 0), count - 1) : 0));
  return { count, segments };
}

/** The ok raw value of a flow's path leaf, or null. */
export function flowValue(f: Pick<FlowRecord, "leaves"> | undefined, leafId: string): number | null {
  const v = (f?.leaves as Record<string, { value?: unknown; status?: unknown } | undefined> | undefined)?.[leafId];
  return v?.status === "ok" && typeof v.value === "number" && Number.isFinite(v.value) ? v.value : null;
}

/**
 * The `flowId` route segment as a flow id: Next may hand it over still percent-encoded ("auto%3A…") or
 * decoded; either way the result is checked by the caller with isFlowId. A malformed escape is null.
 */
export function decodeFlowParam(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!raw.includes("%")) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** /sets/<set>/flows/<flow id, encoded>, from checked ids. */
export const flowHref = (setId: string, flowId: string, query = ""): string =>
  `/sets/${encodeURIComponent(setId)}/flows/${encodeURIComponent(flowId)}${query}`;
export const flowsPath = (setId: string): string => `/sets/${encodeURIComponent(setId)}/flows`;
