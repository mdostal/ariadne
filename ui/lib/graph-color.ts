// What each App graph node is coloured by (ui-graph-color-filter, G1 brief view 18a and rule (a)): the
// "Colour by" options, the colour parameter's allowlist, and per node the mark the canvas, the list and
// the details panel draw. Built on the server page from what the read library returned (loadScores under
// the selected curves, leafQuantiles for the member's viewport class and scope); the client receives the
// result as plain JSON and only bins it (ui/lib/scale.ts). Nothing here computes a score or a quantile:
// the raw value, its calibration and score come from loadScores (leafCell, ui/lib/leaf-cells.ts), and
// the quantile from leafQuantiles.
//
// Palette rule (rule (a)): a calibrated leaf, a family score and complexity use the score palette; a raw
// leaf with a within-set quantile uses the relative palette; a raw value with no quantile (the snapshot
// is in no crawl set) is plain; no value (n/a, failed, not measured, a null family) is "none": neutral
// fill, dotted outline, and its designed words.
import { familiesCounted, leavesCounted, type LeafDef, type LeafQuantiles, type ScoredLeaf, type ScoredSubject } from "@/lib/read";
import { leafCell, leavesOf } from "@/lib/leaf-cells";
import { complexityReasonText, familyLabel, formatValue, reasonText, SCOPE_LABEL, unitWord, type Scope } from "@/lib/score-words";

export type NodeMark =
  /** A raw leaf value in the relative palette: its within-set quantile (leafQuantiles) and the value text. */
  | { kind: "relative"; quantile: number; text: string; short: string; whole: boolean }
  /** A calibrated 0-1 score (a calibrated leaf, a family or complexity), with the raw value text for a leaf. */
  | { kind: "score"; score: number; raw: string | null; note: string | null; short: string; whole: boolean }
  /** A raw value with no quantile (no crawl set to rank within): no fill. */
  | { kind: "plain"; text: string; short: string; whole: boolean }
  /** No value: the designed words (rule (c)). */
  | { kind: "none"; text: string };

export interface GraphColoring {
  /** The checked colour parameter: "" (no colour), a leaf id, "family:<id>" or "complexity". */
  color: string;
  /** What the fill shows, in words: "items.controls · Whole page". "" with no colour. */
  label: string;
  /** Whether the colour is a raw leaf (the band filter applies when `quantiles` is set). */
  leaf: boolean;
  /** One mark per GraphViewModel node, or null with no colour. */
  marks: NodeMark[] | null;
  /** The coloured leaf's within-set quantile per node (null where it has none), or null when the colour is not a leaf with quantiles. */
  quantiles: (number | null)[] | null;
  /** ScoreScale's props for the fill legend. */
  legend: { relativeOver: string | null; noRelative: string; curves: string | null };
}

export interface ColorOption {
  value: string;
  label: string;
  disabled: boolean;
}
export interface ColorGroup {
  label: string;
  options: ColorOption[];
}

/** The families and their leaves as the colour menu lists them (ui/lib/columns.ts familiesOf). */
export interface ColorFamily {
  id: string;
  label: string;
  leaves: { id: string; unit: string }[];
}

/** The words on a family or complexity option while no curves version resolves (rule (c)). */
export const NOT_CALIBRATED = "not yet calibrated";

/** The "Colour by" menu: "None", one group of leaves per family, then Scores (families and complexity). */
export function colorGroups(families: readonly ColorFamily[], calibrated: boolean): ColorGroup[] {
  const off = calibrated ? "" : ` (${NOT_CALIBRATED})`;
  return [
    { label: "", options: [{ value: "", label: "None (neutral fill)", disabled: false }] },
    ...families.map((f) => ({ label: f.label, options: f.leaves.map((l) => ({ value: l.id, label: `${l.id} (${l.unit})`, disabled: false })) })),
    {
      label: "Scores",
      options: [
        ...families.map((f) => ({ value: `family:${f.id}`, label: `${f.label} family${off}`, disabled: !calibrated })),
        { value: "complexity", label: `Complexity${off}`, disabled: !calibrated },
      ],
    },
  ];
}

/**
 * The colour parameter checked against the menu: a listed, enabled option's value, else "" (no colour).
 * A family or complexity asked for while nothing is calibrated falls back to "". Never echoed.
 */
export function colorParam(raw: unknown, groups: readonly ColorGroup[]): string {
  if (typeof raw !== "string" || raw === "") return "";
  for (const g of groups) for (const o of g.options) if (o.value === raw) return o.disabled ? "" : o.value;
  return "";
}

const scoreText = (s: number): string => s.toFixed(2);

/** A raw leaf's mark: none, the score pill (calibrated), the relative chip (with a quantile) or plain. */
function leafMark(leaves: ReadonlyMap<string, ScoredLeaf>, def: LeafDef | undefined, leafId: string, scope: Scope, q: number | undefined): NodeMark {
  const c = leafCell(leaves, def, leafId, scope);
  if (c.kind === "none") return { kind: "none", text: c.words };
  const text = `${formatValue(c.value)} ${unitWord(leafId, def?.unit)}`.trim();
  const short = formatValue(c.value);
  const whole = c.leaf.scope === "whole";
  if (c.leaf.calibration === "calibrated" && typeof c.leaf.score === "number" && Number.isFinite(c.leaf.score)) {
    return { kind: "score", score: c.leaf.score, raw: text, note: null, short: scoreText(c.leaf.score), whole };
  }
  if (typeof q === "number") return { kind: "relative", quantile: q, text, short, whole };
  return { kind: "plain", text, short, whole };
}

function familyMark(subject: ScoredSubject | null, familyId: string): NodeMark {
  const fam = subject?.families.find((f) => f.family === familyId);
  if (!fam) return { kind: "none", text: "not measured" };
  if (fam.score === null || !Number.isFinite(fam.score)) return { kind: "none", text: reasonText(fam.reason) };
  const { k, n } = leavesCounted(fam);
  return { kind: "score", score: fam.score, raw: null, note: `basic average · ${k} of ${n} leaves`, short: scoreText(fam.score), whole: false };
}

function complexityMark(subject: ScoredSubject | null): NodeMark {
  if (!subject) return { kind: "none", text: "not measured" };
  if (subject.complexity === null || !Number.isFinite(subject.complexity)) return { kind: "none", text: complexityReasonText(subject.excluded) };
  const { k, n } = familiesCounted(subject);
  const left = subject.excluded.length > 0 ? ` (left out: ${subject.excluded.map((e) => e.family).join(", ")})` : "";
  return { kind: "score", score: subject.complexity, raw: null, note: `basic average · ${k} of ${n} families${left}`, short: scoreText(subject.complexity), whole: false };
}

export interface ColoringInput {
  /** The checked colour parameter (colorParam). */
  color: string;
  scope: Scope;
  /** The node state ids, in GraphViewModel order. */
  stateIds: readonly string[];
  /** loadScores' per-state subjects, or null when the snapshot has no usable scores. */
  states: Readonly<Record<string, { fold: ScoredSubject; page: ScoredSubject } | undefined>> | null;
  /** The graded curves version (LoadedScores.curves), or null when uncalibrated. */
  curves: string | null;
  defs: ReadonlyMap<string, LeafDef>;
  families: readonly ColorFamily[];
  /** leafQuantiles for the member's class at `scope`, or null (no set, or it could not be read). */
  quantiles: LeafQuantiles | null;
  /** The quantile key's snapshot id (`${snapshotId}:${stateId}`). */
  snapshotId: string;
  /** What the quantiles were computed over, e.g. "desktop class · Whole page · 12 states". */
  relativeOver: string | null;
  /** Why there is no relative colour (shown in its place in the legend). */
  noRelative: string;
}

/** Each node's mark for the chosen colour, the band's quantiles and the legend's props. */
export function graphColoring(o: ColoringInput): GraphColoring {
  const none: GraphColoring = { color: "", label: "", leaf: false, marks: null, quantiles: null, legend: { relativeOver: null, noRelative: o.noRelative, curves: null } };
  if (!o.color || !o.states) return none;
  const subjectOf = (sid: string): ScoredSubject | null => {
    const s = Object.hasOwn(o.states!, sid) ? o.states![sid] : undefined;
    return (s?.[o.scope] ?? null) as ScoredSubject | null;
  };
  let marks: NodeMark[];
  let quantiles: (number | null)[] | null = null;
  let label: string;
  let leaf = false;
  if (o.color === "complexity") {
    marks = o.stateIds.map((sid) => complexityMark(subjectOf(sid)));
    label = `Complexity · ${SCOPE_LABEL[o.scope]}`;
  } else if (o.color.startsWith("family:")) {
    const fid = o.color.slice("family:".length);
    marks = o.stateIds.map((sid) => familyMark(subjectOf(sid), fid));
    label = `${o.families.find((f) => f.id === fid)?.label ?? familyLabel(fid)} family · ${SCOPE_LABEL[o.scope]}`;
  } else {
    leaf = true;
    const def = o.defs.get(o.color);
    const byKey = o.quantiles?.[`${o.color}@state` as keyof LeafQuantiles] ?? null;
    const qs = o.stateIds.map((sid) => {
      const q = byKey && Object.hasOwn(byKey, `${o.snapshotId}:${sid}`) ? byKey[`${o.snapshotId}:${sid}`] : undefined;
      return typeof q === "number" && Number.isFinite(q) ? q : undefined;
    });
    marks = o.stateIds.map((sid, i) => {
      const subject = subjectOf(sid);
      return leafMark(leavesOf(subject, o.scope), def, o.color, o.scope, qs[i]);
    });
    quantiles = o.quantiles ? qs.map((q) => q ?? null) : null;
    const wholeOnly = !!def && !def.scopes.includes("fold") && !def.scopes.includes("page");
    label = `${o.color} · ${wholeOnly ? "whole (the scope does not apply)" : SCOPE_LABEL[o.scope]}`;
  }
  const anyRelative = marks.some((m) => m.kind === "relative");
  const anyScore = marks.some((m) => m.kind === "score");
  return {
    color: o.color,
    label,
    leaf,
    marks,
    quantiles,
    legend: {
      relativeOver: anyRelative ? o.relativeOver : null,
      noRelative: anyRelative
        ? o.noRelative
        : leaf
          ? o.quantiles
            ? "No relative fill: no state has a value for this leaf at this scope."
            : o.noRelative
          : "Family and complexity fills use the score palette only (no relative fill).",
      curves: anyScore ? o.curves : null,
    },
  };
}
