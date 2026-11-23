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
import type { Box, Control, State } from "../../src/model.ts";

export type OverlayStyle = "solid" | "dashed" | "dotted" | "double" | "hatched";

export interface OverlayItem {
  box: Box;
  kind: string;
  label: string;
  hidden?: boolean;
  url?: string | null;
}

export interface OverlayLegendEntry {
  kind: string;
  label: string;
  style: OverlayStyle;
}

export interface OverlayLayer {
  id: string;
  name: string;
  legend: OverlayLegendEntry[];
  items: OverlayItem[];
  letter?: string;
  empty?: string;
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
  const drawn = all.filter((e) => !e.item.hidden).sort((a, b) => a.item.box.y - b.item.box.y || a.item.box.x - b.item.box.x || a.index - b.index);
  return [...drawn, ...all.filter((e) => e.item.hidden)];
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
