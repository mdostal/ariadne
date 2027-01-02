// The ScreenshotOverlay layer API (G1 brief rule (d); ui-state-detail) and the Controls layer builder.
//
// A layer is plain data: ScreenshotOverlay draws any layer it is given, with its own legend, its own
// box tags and its own text-list section, without code changes. Epic 2's accessibility and contrast
// overlays are new layers built the same way as controlsLayer() below, never a new component.
//
//   type OverlayItem  = { box: Box; kind: string; label: string; hidden?: boolean; url?: string | null }
//   type OverlayLayer = { id: string; name: string; legend: OverlayLegendEntry[]; items: OverlayItem[];
//                         letter?: string; empty?: string }
//   type OverlayLegendEntry = { kind: string; label: string; style: OverlayStyle }
//
// - `box` is in page coordinates, CSS px, the same space as the full-page Screenshot (C1), so the
//   overlay places it as plain fractions of Screenshot.width and height (scroll is never applied).
// - `kind` picks the item's legend entry, and so its outline style. An item whose kind has no legend
//   entry is drawn solid.
// - `label` is the box's accessible name and its text-list row. It is crawled text: React renders it
//   as a text node or an attribute value, never as HTML.
// - `hidden` (optional): the item is listed, marked "hidden", and not drawn.
// - `url` (optional): a crawled URL shown in the item's row through CrawledLink (a link only for
//   http: and https:).
// - `letter` (optional): the layer's tag letter on its boxes and rows (C1, C2 …); default: the first
//   letter of `name`. `empty` (optional): the text shown when the layer has no items.
//
// Styles never rely on colour: every outline is the one ink colour with a white halo. `hatched` is the
// strongest mark: a double outline plus a 45° hatched fill.
//
// This module is pure (no reads, no React), so the client component, the server page and the root
// unit test (test/ui-overlay-layer.test.ts) all import it.
import type { Finding, JudgedTile } from "../../src/quality/viewer-types.ts";
import type { CheckId } from "../../src/quality/rules.ts";
import type { Box, Control, State } from "../../src/model.ts";

export type OverlayStyle = "solid" | "dashed" | "dotted" | "double" | "hatched";

export interface OverlayItem {
  box: Box;
  kind: string;
  label: string;
  hidden?: boolean;
  noBox?: boolean;
  extraBoxes?: readonly Box[];
  tag?: string;
  url?: string | null;
}

export interface OverlayLegendEntry {
  kind: string;
  label: string;
  style: OverlayStyle;
  weight?: "medium" | "heavy";
}

export interface OverlayLayer {
  id: string;
  name: string;
  legend: OverlayLegendEntry[];
  items: OverlayItem[];
  letter?: string;
  empty?: string;
  bands?: boolean;
}

export const OVERLAY_STYLES: readonly OverlayStyle[] = ["solid", "dashed", "dotted", "double", "hatched"];

// ---------- the Controls layer (Epic 1) ----------

export type ControlKind = "link" | "action" | "input" | "risky";

export const CONTROLS_LEGEND: OverlayLegendEntry[] = [
  { kind: "link", label: "link", style: "solid" },
  { kind: "action", label: "action", style: "dashed" },
  { kind: "input", label: "input", style: "dotted" },
  { kind: "risky", label: "risky, never pressed", style: "hatched" },
];

const INPUT_ROLES = new Set(["textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "listbox"]);
const INPUT_TAGS = new Set(["select", "textarea", "input"]);

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A stored box as four finite numbers (a damaged graph.json can hold anything); sizes are never negative. */
export function cleanBox(b: unknown): Box {
  const o = (typeof b === "object" && b !== null ? b : {}) as Record<string, unknown>;
  return { x: num(o.x), y: num(o.y), width: Math.max(0, num(o.width)), height: Math.max(0, num(o.height)) };
}

/** risky when risk is set; input by role or tag; link by role; action otherwise (ui-state-detail design decision). */
export function controlKind(c: Pick<Control, "role" | "tag" | "risk">): ControlKind {
  if (c.risk !== null && c.risk !== undefined) return "risky";
  const role = str(c.role);
  if (INPUT_ROLES.has(role) || INPUT_TAGS.has(str(c.tag).toLowerCase())) return "input";
  if (role === "link") return "link";
  return "action";
}

/** `${kind}: ${role} "${name || '(unnamed)'}"`, e.g. `action: button "Start free trial"`. */
export function controlLabel(c: Pick<Control, "role" | "name" | "tag" | "risk">): string {
  return `${controlKind(c)}: ${str(c.role)} "${str(c.name) || "(unnamed)"}"`;
}

/** The controls of a state that are objects (a null or primitive entry in a damaged file is left out). */
export function stateControls(s: Pick<State, "controls">): Control[] {
  return Array.isArray(s.controls) ? s.controls.filter((c): c is Control => typeof c === "object" && c !== null && !Array.isArray(c)) : [];
}

/** The Controls layer of a state: one item per control, hidden ones listed but not drawn. */
export function controlsLayer(s: Pick<State, "controls">): OverlayLayer {
  return {
    id: "controls",
    name: "Controls",
    letter: "C",
    empty: "No controls on this state.",
    legend: CONTROLS_LEGEND,
    items: stateControls(s).map((c) => ({
      box: cleanBox(c.box),
      kind: controlKind(c),
      label: controlLabel(c),
      hidden: c.visibility === "hidden",
      url: typeof c.href === "string" ? c.href : null,
    })),
  };
}

/**
 * The Risky layer (pass 2, option C "Findings first"): the risky controls only, never pressed by the
 * crawler, each keeping the tag it has in the Controls layer (C6, C8, …), so the two layers name a control
 * the same way. Hidden risky controls are listed, not drawn, as in the Controls layer.
 */
export function riskyLayer(s: Pick<State, "controls">): OverlayLayer {
  const controls = controlsLayer(s);
  let n = 0;
  const tags = new Map<number, string>();
  for (const { item, index } of readingOrder(controls.items)) if (!item.hidden && !item.noBox) tags.set(index, `C${++n}`);
  return {
    id: "risky",
    name: "Risky, never pressed",
    letter: "R",
    empty: "No risky control on this state.",
    legend: CONTROLS_LEGEND.filter((l) => l.kind === "risky"),
    items: controls.items.flatMap((item, index) => (item.kind === "risky" ? [{ ...item, tag: tags.get(index) }] : [])),
  };
}

/** Control counts by kind for the facts panel: every control counts under its kind; `hidden` counts the hidden ones again. */
export function controlCounts(s: Pick<State, "controls">): Record<ControlKind | "hidden" | "total", number> {
  const counts = { total: 0, link: 0, action: 0, input: 0, risky: 0, hidden: 0 };
  for (const c of stateControls(s)) {
    counts.total++;
    counts[controlKind(c)]++;
    if (c.visibility === "hidden") counts.hidden++;
  }
  return counts;
}

// ---------- geometry shared by the component and its tests ----------

/** The style of an item: its legend entry's, or solid when its kind has none. */
export function styleOf(layer: Pick<OverlayLayer, "legend">, kind: string): OverlayStyle {
  return layer.legend.find((l) => l.kind === kind)?.style ?? "solid";
}

/**
 * Reading order (top, then left; ties keep the layer's order). Drawn items come first in that order,
 * then the hidden ones in the layer's order. Each entry keeps the item's index in `items`.
 */
export function readingOrder(items: readonly OverlayItem[]): { item: OverlayItem; index: number }[] {
  const all = items.map((item, index) => ({ item, index }));
  const hasBox = ({ item }: { item: OverlayItem }) => !item.hidden && !item.noBox;
  const drawn = all.filter(hasBox).sort((a, b) => a.item.box.y - b.item.box.y || a.item.box.x - b.item.box.x || a.index - b.index);
  return [...drawn, ...all.filter((e) => !hasBox(e))];
}

/**
 * A box as percentages of the image (left, top, width, height), clamped to the image, and whether it
 * had to be clamped ("outside image"). `width` and `height` are Screenshot.width and height.
 */
export function placeBox(box: Box, width: number, height: number): { left: number; top: number; width: number; height: number; outside: boolean } {
  const x0 = Math.min(Math.max(box.x, 0), width);
  const y0 = Math.min(Math.max(box.y, 0), height);
  const x1 = Math.min(Math.max(box.x + box.width, 0), width);
  const y1 = Math.min(Math.max(box.y + box.height, 0), height);
  // One CSS px of slack: collector boxes are fractional, and a box that ends on the page edge is inside.
  const outside = box.x < -1 || box.y < -1 || box.x + box.width > width + 1 || box.y + box.height > height + 1;
  const pct = (v: number, of: number): number => (of > 0 ? (v / of) * 100 : 0);
  return { left: pct(x0, width), top: pct(y0, height), width: pct(x1 - x0, width), height: pct(y1 - y0, height), outside };
}

/** In the fold by the pinned fold rule (boxes are page coordinates): box.y < viewport.height && box.x < viewport.width. */
export function inFold(box: Box, foldY: number, foldX: number): boolean {
  return box.y < foldY && box.x < foldX;
}

/**
 * Where the phone preview of State detail is cut (mobile-state-detail): at the fold, the first screen,
 * when the page is taller than it; null when the preview is not cut (no fold known, or a page that ends
 * above the fold). In page px, like the boxes.
 */
export function previewCrop(foldY: number | null, height: number): number | null {
  return foldY !== null && foldY > 0 && foldY < height ? foldY : null;
}

/**
 * Whether a box shows in the cut preview: its top edge lies above the cut. The preview is fit width, so
 * only the height matters. With no cut every box shows. A row whose box does not show opens the viewer.
 */
export function inPreview(box: Box, crop: number | null): boolean {
  return crop === null || box.y < crop;
}

// 5 styles x 3 weights give 15 outlines. The last row reuses those of the six checks that never draw a box
// (missing-main, missing-h1, error-page, empty-state, dead-end, heavy-screen), so no two outlines of those look
// alike. The generated-page tells (eyebrow to nested-card) run out of outlines and reuse the first row; the
// legend names each check, so a shared outline stays readable.
const CHECK_MARKS = {
  "page-overflow": 0, "target-size": 1, "chrome-share": 2, "chrome-no-main": 3, "unnamed-control": 4,
  "ambiguous-link": 5, "missing-main": 6, "missing-h1": 7, "nav-drift": 8, "error-page": 9,
  "empty-state": 10, overlap: 11, "edge-overflow": 12, "dead-end": 13, "heavy-screen": 14,
  "clipped-text": 6, "designed-truncation": 7, "fixed-overlay": 9, "text-size": 10, contrast: 13, "contrast-review": 14,
  eyebrow: 0, "gradient-text": 1, "side-tab": 2, "transition-all": 3, "ease-in": 4, "undefined-ease-var": 5,
  "mono-label": 8, "nested-card": 11,
} satisfies Record<CheckId, number>;

export const FINDING_CHECKS = Object.keys(CHECK_MARKS);

export const FINDING_CLASSES = { decisive: "decided by code", "judge-confirms": "sent to the judge" } as const;

export function findingsLayer(findings: readonly Finding[]): OverlayLayer {
  const checks = [...new Set(findings.map((finding) => finding.check))].sort();
  return {
    id: "findings", name: "Findings", letter: "F", empty: "No findings on this state.",
    legend: checks.map((kind): OverlayLegendEntry => {
      const mark = Object.hasOwn(CHECK_MARKS, kind) ? CHECK_MARKS[kind as CheckId] : 0;
      return { kind, label: kind, style: OVERLAY_STYLES[mark % 5], weight: mark < 5 ? undefined : mark < 10 ? "medium" : "heavy" };
    }),
    items: findings.map(({ check, class: group, severity, boxes, evidence }) => ({
      box: cleanBox(boxes[0]), extraBoxes: boxes.slice(1).map(cleanBox), noBox: boxes.length === 0,
      kind: check, label: `${check}: ${FINDING_CLASSES[group]} · ${severity} · ${evidence}`,
    })),
  };
}

export function judgementLayer(tiles: readonly JudgedTile[], width: number, viewportHeight: number | null): OverlayLayer {
  return {
    id: "judgement", name: "Model judgement", bands: true, legend: [{ kind: "tile", label: "Judged tile", style: "double" }],
    items: tiles.map((tile) => {
      const criteria = tile.asked.map((criterion) => {
        const cell = tile.cells.find((entry) => entry.criterion === criterion);
        return cell?.status === "scored" && cell.median !== null && cell.range
          ? `${criterion}, median ${cell.median}, range ${cell.range.join("–")}`
          : `${criterion}, unscored`;
      });
      const counted = tile.counted.map((f) => `${f.criterion}, ${f.severity} · “${f.region}” · “${f.text}”`);
      const y = tile.aligned === "bottom" ? tile.y : tile.index * (viewportHeight ?? 0);
      return {
        kind: "tile", tag: `Tile ${tile.index}`,
        box: { x: 0, y, width, height: viewportHeight ?? 0 }, noBox: !viewportHeight,
        label: [`Criteria asked · ${criteria.join("; ") || "none"}`, `Counted findings · ${counted.join("; ") || "none"}`].join("\n"),
      };
    }),
  };
}
