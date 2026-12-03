// Geometry (story clean-checks-geometry): six of the deterministic "clean" checks of design discussion
// 3.5, on every kind: route view of the manifest (C1; viewer and guide views are owned by the
// viewer-guide family), at the sizes where each runs, against a sandbox instance
// served from the frozen seed. Run it through playwright.sandbox.config.ts (see its header); it repairs
// nothing. Every number comes from scenarios/ui-quality/thresholds.yaml (C9), read through inputs.ts; this
// file holds no threshold value, only the C9 key names.
//
//   check 2   target size and gap. Every rendered standalone control measures at least target_min_px in
//             width and in height, and every two standalone controls whose boxes are not nested are at
//             least target_gap_px apart. An inline link (INLINE-LINK RULE below, C9's global rule) takes
//             exception_rules.inline-link.min_px on each getClientRects() fragment and has no gap rule. An `equivalent` exception of
//             the view's entry (C1) measures nothing matching (or inside) its selector, and measures the
//             controls matching its mirror at target_min_px in their place. Sizes: C9 check_sizes check-2.
//   check 3   text size. No rendered text, and no form control's text, has a computed font size under
//             text_min_rem (in rem of the root element's font size); in a touch project (C15 touch: true)
//             no text-entry input, select or textarea is under control_text_min_px_touch. C9 is silent:
//             every size the entry lists.
//   check 4   sticky columns. The cells with position: sticky and a set left or right take, per table (or
//             per parent when there is no table), at most sticky_max_fraction.<size> of the viewport
//             width. Sizes: C9 check_sizes check-4 (phone and tablet; each must have a sticky_max_fraction key).
//   check 9   no two interactive elements overlap. Boxes are clipped to every ancestor that clips its
//             overflow; nested pairs are not compared; .ov-box (the overlay boxes, which nest) is exempt;
//             the window and every scroll container are at position 0, so a sticky header is measured
//             in its flow position. Sizes: C9 check_sizes check-9.
//   check 10  no clipped text without a way to read it. An element whose overflow is hidden or clip, and
//             that cuts off some of its own text, fails, unless the pointer is fine (C15 touch: false) and
//             the nearest title on the clipped text's path holds the element's full text. Sizes: C9
//             check_sizes check-10.
//   check 11  chrome above the primary content. The top of the first rendered element matching the
//             entry's `primary` (else manifest.ts PRIMARY_FALLBACK) is at most chrome_max_fraction_phone
//             of the viewport height from the top of the page. Sizes: C9 check_sizes check-11 (phone).
//
// One named test per view, check and size ("<view> check-<n> at <size>", tagged @<size>, so it is listed
// only in the project of that size). Geometry does not depend on the colour scheme: the page is never
// switched to dark, and no test runs per scheme. A test visits every page state of the entry whose
// seed-index entry is clock: static. The C8 rule (known-failures.ts) decides each outcome against
// ui/e2e/known-failures/geometry/; a stale or malformed file there fails this file at load, under any
// filter. Nothing is retried.
//
// Last, page-less unit tests of the probe on planted markup (desktop project only).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath, urlForKind } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue, type PageState, type View } from "./inputs";
import {
  C1_VIEWS, CheckFailure, EXPECTED_FAILURE, isCheckFailure, KnownFailures, NOT_SERVED, skipForNullThresholds, type SizeId,
} from "./known-failures";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const known = new KnownFailures("geometry", undefined, { isFailure: isCheckFailure });
const threshold = (name: string) => thresholdValue(inputs.thresholds, name);

/** The checks this spec runs; a view runs only those its entry lists. */
const GEOMETRY_CHECKS = [2, 3, 4, 9, 10, 11] as const;
type GeometryCheck = (typeof GEOMETRY_CHECKS)[number];
/** The sizes that are projects of the sandbox config (C15 ids). */
const PROJECT_SIZES = ["phone", "tablet", "tablet-landscape", "half-window", "reflow", "desktop"];
/** What a geometry C8 file's fix_story may name (story decision): the shared fix, the six view stories, or intake. */
export const GEOMETRY_FIX_STORIES = [
  "mobile-foundation", "mobile-app-graph", "mobile-state-detail", "mobile-states-table", "mobile-flows-table",
  "mobile-viewport-compare", "mobile-flow-detail", "intake",
];
/** C9: check 9 exempts the overlay boxes (the controls they mark nest). */
const CHECK9_EXEMPT = ".ov-box";

/** The primary-content fallback of check 11 (C1): manifest.ts PRIMARY_FALLBACK, carried by browser-inputs.ts. */
const PRIMARY_FALLBACK = inputs.primary_fallback;

/** Where a check runs: C9 check_sizes (or the entry's sizes, as the loader resolved them); check 4 requires a sticky_max_fraction key for every listed size. */
export function sizesFor(view: View, n: GeometryCheck): string[] {
  const listed = view.check_sizes[`check-${n}`];
  if (n === 4) {
    for (const s of listed) {
      if (!(s in inputs.thresholds.sticky_max_fraction)) {
        throw new Error(`${view.id} check-4 runs at ${s}, which has no sticky_max_fraction key in C9`);
      }
    }
  }
  return listed;
}

/** The C9 thresholds a check needs at a size; a null one skips the test. */
function thresholdNames(n: GeometryCheck, size: string): string[] {
  const touch = inputs.sizes[size].touch;
  switch (n) {
    case 2: return ["target_min_px", "target_gap_px", "exception_rules.inline-link.min_px"];
    case 3: return touch ? ["text_min_rem", "control_text_min_px_touch"] : ["text_min_rem"];
    case 4: return [`sticky_max_fraction.${size}`];
    case 9: return [];
    case 10: return [];
    case 11: return ["chrome_max_fraction_phone"];
  }
}

// ---------- the probe: runs in the page, self-contained (Playwright serialises it) ----------

export interface ProbeArgs {
  check: GeometryCheck;
  /** C15 touch of the size: a coarse pointer. */
  touch: boolean;
  /** Check 2. */
  targetMin?: number;
  gapMin?: number;
  inlineMin?: number;
  /** Check 2: the view's equivalent exceptions for check 2. */
  equivalent?: { selector: string; mirror: string }[];
  /** Check 3. */
  textMinRem?: number;
  controlMinPx?: number;
  /** Check 4. */
  stickyMax?: number;
  /** Checks 4 and 11: the C15 size's viewport, in CSS px. */
  viewport?: { width: number; height: number };
  /** Check 9. */
  overlapExempt?: string;
  /** Check 11. */
  chromeMax?: number;
  primary?: string;
  fallback?: string;
}

export interface ProbeResult {
  problems: string[];
  /** What the probe measured, for the test's annotations. */
  notes: string[];
  /** Set when the page cannot be measured at all (not a check failure). */
  broken: string | null;
}

/** Measures one check on the loaded page. Every helper is inside, so the function can be sent to the page. */
export function probe(a: ProbeArgs): ProbeResult {
  const problems: string[] = [];
  const notes: string[] = [];
  /** Sub-pixel tolerance of a box comparison, in CSS px (one 1/64 px layout unit). */
  const EPS = 1 / 64;
  const INTERACTIVE = [
    "a[href]", "button", 'input:not([type="hidden"])', "select", "textarea", "summary",
    ...["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option",
      "slider", "spinbutton", "combobox", "searchbox", "textbox", "treeitem"].map((r) => `[role="${r}"]`),
  ].join(", ");
  type Box = { l: number; t: number; r: number; b: number };

  const round = (x: number) => Math.round(x * 10) / 10;
  const sig = (el: Element): string => {
    const cls = [...el.classList].slice(0, 2).map((c) => `.${c}`).join("");
    const label = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ");
    return `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls}${label ? ` "${label.slice(0, 30)}${label.length > 30 ? "…" : ""}"` : ""}`;
  };
  const shape = (el: Element): string => `${el.tagName.toLowerCase()}${[...el.classList].slice(0, 2).map((c) => `.${c}`).join("")}`;
  /**
   * The visually hidden pattern (.sr-only): the element or an ancestor is clipped to nothing (a clip rect
   * of zero width or height, or clip-path inset(50%)), or hides its overflow in a box of one CSS pixel or
   * less in either direction. Its text is for screen readers and is not drawn.
   */
  const hiddenCache = new Map<Element, boolean>();
  const visuallyHidden = (el: Element | null): boolean => {
    if (!el || el === document.body || el === document.documentElement) return false;
    const hit = hiddenCache.get(el);
    if (hit !== undefined) return hit;
    const cs = getComputedStyle(el);
    const rect = cs.clip.match(/^rect\(([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px\)$/);
    const r = el.getBoundingClientRect();
    const clips = cs.overflowX !== "visible" && cs.overflowY !== "visible";
    const own = (rect !== null && (Number(rect[2]) - Number(rect[4]) <= 0 || Number(rect[3]) - Number(rect[1]) <= 0)) ||
      cs.clipPath === "inset(50%)" || (clips && (r.width <= 1 || r.height <= 1));
    const out = own || visuallyHidden(el.parentElement);
    hiddenCache.set(el, out);
    return out;
  };
  /** Rendered and visible: a box, visibility visible, and not visually hidden. */
  const rendered = (el: Element): boolean => {
    if (el.getClientRects().length === 0) return false;
    if (getComputedStyle(el).visibility !== "visible") return false;
    return !visuallyHidden(el);
  };
  /** Entirely above or left of the page (the skip link before it is focused). */
  const offPage = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    return r.bottom + window.scrollY <= 0 || r.right + window.scrollX <= 0;
  };
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  };
  /** The element a pointer aims at: a checkbox or radio inside a label is hit through its label. */
  const targetOf = (el: Element): Element => {
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      const label = el.closest("label");
      if (label) return label;
    }
    return el;
  };
  /** The part of an element's box that is not clipped by an ancestor's overflow; null when nothing is visible. */
  const visibleBox = (el: Element): Box | null => {
    const box = boxOf(el);
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      const cx = cs.overflowX !== "visible";
      const cy = cs.overflowY !== "visible";
      if (cx || cy) {
        const pr = p.getBoundingClientRect();
        const l = pr.left + p.clientLeft;
        const t = pr.top + p.clientTop;
        if (cx) { box.l = Math.max(box.l, l); box.r = Math.min(box.r, l + p.clientWidth); }
        if (cy) { box.t = Math.max(box.t, t); box.b = Math.min(box.b, t + p.clientHeight); }
      }
      if (cs.position === "fixed") break;
    }
    return box.r - box.l > EPS && box.b - box.t > EPS ? box : null;
  };
  const distance = (x: Box, y: Box): number => {
    const dx = Math.max(0, y.l - x.r, x.l - y.r);
    const dy = Math.max(0, y.t - x.b, x.t - y.b);
    return Math.hypot(dx, dy);
  };
  const nested = (x: Element, y: Element) => x === y || x.contains(y) || y.contains(x);
  const hasWord = (s: string) => /[\p{L}\p{N}]/u.test(s);
  const textNodes = (root: Node): Text[] => {
    const out: Text[] = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (/\S/.test((n as Text).data)) out.push(n as Text);
    return out;
  };
  /** Lists at most `max` grouped lines, then how many more. */
  const listed = (lines: string[], max = 12): string[] => {
    const counts = new Map<string, number>();
    for (const l of lines) counts.set(l, (counts.get(l) ?? 0) + 1);
    const out = [...counts.entries()].map(([l, c]) => (c > 1 ? `${l} (x${c})` : l));
    return out.length > max ? [...out.slice(0, max), `(+${out.length - max} more)`] : out;
  };
  const controls = (): Element[] => [...document.querySelectorAll(INTERACTIVE)].filter((el) => rendered(el) && !offPage(el));
  const toTop = () => {
    window.scrollTo(0, 0);
    for (const el of document.querySelectorAll("body *")) {
      if (el.scrollTop !== 0) el.scrollTop = 0;
      if (el.scrollLeft !== 0) el.scrollLeft = 0;
    }
  };

  /**
   * INLINE-LINK RULE (C9 exception_rules.inline-link, scope global; the one definition): an anchor whose
   * computed display is inline and whose nearest block ancestor holds other text, a letter or a digit
   * in rendered text outside every control. No view entry lists it.
   */
  const isInlineLink = (el: Element): boolean => {
    if (el.tagName !== "A" || getComputedStyle(el).display !== "inline") return false;
    let block = el.parentElement;
    while (block && ["inline", "contents"].includes(getComputedStyle(block).display)) block = block.parentElement;
    if (!block) return false;
    for (const n of textNodes(block)) {
      const parent = n.parentElement;
      if (!parent || el.contains(parent) || !rendered(parent)) continue;
      const c = parent.closest(INTERACTIVE);
      if (c && block.contains(c)) continue;
      if (hasWord(n.data)) return true;
    }
    return false;
  };

  toTop();

  if (a.check === 2) {
    const targetMin = a.targetMin!;
    const gapMin = a.gapMin!;
    const inlineMin = a.inlineMin!;
    const eq = a.equivalent ?? [];
    const excepted = (el: Element) => eq.some((e) => el.closest(e.selector) !== null);
    const mirrored = (el: Element) => eq.some((e) => el.matches(e.mirror));
    for (const e of eq) {
      const present = [...document.querySelectorAll(e.selector)].some(rendered);
      const mirrors = [...document.querySelectorAll(e.mirror)].filter(rendered);
      notes.push(`equivalent ${e.selector}: ${present ? "on the page" : "not on the page"}; mirror ${e.mirror}: ${mirrors.length} measured at target_min_px`);
      if (present && mirrors.length === 0) problems.push(`${e.selector} is excepted as equivalent, but its mirror ${e.mirror} matches no rendered control`);
    }
    const seen = new Set<Element>();
    const standalone: Element[] = [];
    const small: string[] = [];
    let inlineCount = 0;
    const candidates = [...controls(), ...eq.flatMap((e) => [...document.querySelectorAll(e.mirror)].filter((el) => rendered(el) && !offPage(el)))];
    for (const el of candidates) {
      const isMirror = mirrored(el);
      if (!isMirror && excepted(el)) continue;
      const target = targetOf(el);
      if (seen.has(target)) continue;
      seen.add(target);
      const inline = !isMirror && isInlineLink(target);
      const min = inline ? inlineMin : targetMin;
      if (inline) {
        inlineCount++;
        const rects = [...target.getClientRects()].filter((rect) => rect.width > 0 || rect.height > 0);
        const list = rects.length > 0 ? rects : [target.getBoundingClientRect()];
        const bad = list.filter((rect) => rect.width + EPS < min || rect.height + EPS < min);
        if (bad.length > 0) {
          bad.sort((x, y) => Math.min(x.width, x.height) - Math.min(y.width, y.height));
          const r = bad[0];
          small.push(`inline link ${shape(target)} ${round(r.width)}x${round(r.height)}`);
        }
      } else {
        standalone.push(target);
        const r = target.getBoundingClientRect();
        if (r.width + EPS < min || r.height + EPS < min) {
          small.push(`${isMirror ? "mirror " : ""}${shape(target)} ${round(r.width)}x${round(r.height)}`);
        }
      }
    }
    notes.push(`${standalone.length} standalone control(s) at target_min_px, ${inlineCount} inline link(s) at inline-link.min_px`);
    if (small.length > 0) problems.push(`${small.length} control(s) under the minimum: ${listed(small).join("; ")}`);
    const boxes = standalone.map((el) => ({ el, box: visibleBox(el) })).filter((x): x is { el: Element; box: Box } => x.box !== null);
    const close: string[] = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (nested(boxes[i].el, boxes[j].el)) continue;
        const d = distance(boxes[i].box, boxes[j].box);
        if (d + EPS < gapMin) close.push(`${shape(boxes[i].el)} and ${shape(boxes[j].el)} ${round(d)}px apart`);
      }
    }
    if (close.length > 0) problems.push(`${close.length} pair(s) of neighbouring controls under target_gap_px: ${listed(close).join("; ")}`);
  } else if (a.check === 3) {
    const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const minPx = a.textMinRem! * rootPx;
    const small: string[] = [];
    let measured = 0;
    for (const n of textNodes(document.body)) {
      const p = n.parentElement;
      if (!p || !rendered(p)) continue;
      if (p.closest("script, style, noscript, template, option, optgroup")) continue;
      measured++;
      const fs = parseFloat(getComputedStyle(p).fontSize);
      if (fs + 0.01 < minPx) small.push(`${shape(p)} at ${round(fs)}px`);
    }
    const TEXT_ENTRY_SKIP = ["hidden", "checkbox", "radio", "range", "color", "file", "button", "submit", "reset", "image"];
    const fields = [...document.querySelectorAll("input, select, textarea")].filter((el) => rendered(el) && !(el instanceof HTMLInputElement && TEXT_ENTRY_SKIP.includes(el.type)));
    const smallFields: string[] = [];
    for (const el of fields) {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs + 0.01 < minPx) small.push(`${shape(el)} at ${round(fs)}px`);
      if (a.touch && fs + 0.01 < a.controlMinPx!) smallFields.push(`${sig(el)} at ${round(fs)}px`);
    }
    notes.push(`${measured} text run(s) and ${fields.length} form control(s) measured; root font size ${rootPx}px`);
    if (small.length > 0) problems.push(`${small.length} text run(s) under text_min_rem (${round(minPx)}px): ${listed(small).join("; ")}`);
    if (smallFields.length > 0) problems.push(`${smallFields.length} form control(s) under control_text_min_px_touch: ${listed(smallFields).join("; ")}`);
  } else if (a.check === 4) {
    const vw = a.viewport!.width;
    const groups = new Map<Element, { left: Box | null; right: Box | null; cells: number; sample: Element }>();
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.position !== "sticky") continue;
      const side = cs.left !== "auto" ? "left" : cs.right !== "auto" ? "right" : null;
      if (!side || !rendered(el)) continue;
      const key = el.closest("table") ?? el.parentElement ?? el;
      const g = groups.get(key) ?? { left: null, right: null, cells: 0, sample: el };
      const b = boxOf(el);
      const cur = g[side];
      g[side] = cur ? { l: Math.min(cur.l, b.l), t: Math.min(cur.t, b.t), r: Math.max(cur.r, b.r), b: Math.max(cur.b, b.b) } : b;
      g.cells++;
      groups.set(key, g);
    }
    for (const [key, g] of groups) {
      const width = (g.left ? g.left.r - g.left.l : 0) + (g.right ? g.right.r - g.right.l : 0);
      const fraction = width / vw;
      notes.push(`${shape(key)}: ${g.cells} sticky cell(s) (${shape(g.sample)}), ${round(width)}px of ${vw}px`);
      if (fraction > a.stickyMax! + 1e-9) {
        problems.push(`${shape(key)} has a sticky column (${shape(g.sample)}, ${g.cells} cell(s)) ${round(width)}px wide, ${round(fraction * 100)}% of the ${vw}px viewport, over sticky_max_fraction (${round(a.stickyMax! * 100)}%)`);
      }
    }
    if (groups.size === 0) notes.push("no sticky column");
  } else if (a.check === 9) {
    const exempt = a.overlapExempt!;
    const items = controls()
      .filter((el) => el.closest(exempt) === null)
      .map(targetOf)
      .filter((el, i, all) => all.indexOf(el) === i)
      .map((el) => ({ el, box: visibleBox(el) }))
      .filter((x): x is { el: Element; box: Box } => x.box !== null);
    const overlaps: string[] = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (nested(items[i].el, items[j].el)) continue;
        const x = items[i].box;
        const y = items[j].box;
        const w = Math.min(x.r, y.r) - Math.max(x.l, y.l);
        const h = Math.min(x.b, y.b) - Math.max(x.t, y.t);
        if (w > EPS && h > EPS) overlaps.push(`${sig(items[i].el)} and ${sig(items[j].el)} overlap by ${round(w)}x${round(h)}`);
      }
    }
    notes.push(`${items.length} interactive element(s) compared at scroll position 0 (${exempt} exempt)`);
    if (overlaps.length > 0) problems.push(`${overlaps.length} overlapping pair(s): ${listed(overlaps).join("; ")}`);
  } else if (a.check === 10) {
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    const clipped: string[] = [];
    let readable = 0;
    for (const el of document.querySelectorAll("body *")) {
      if (el.matches("input, select, textarea, option, optgroup, script, style")) continue;
      const cs = getComputedStyle(el);
      const hx = cs.overflowX === "hidden" || cs.overflowX === "clip";
      const hy = cs.overflowY === "hidden" || cs.overflowY === "clip";
      if (!hx && !hy) continue;
      if (!rendered(el)) continue;
      const overX = hx && el.scrollWidth > el.clientWidth + 1;
      const overY = hy && el.scrollHeight > el.clientHeight + 1;
      if (!overX && !overY) continue;
      const r = el.getBoundingClientRect();
      const clip = { l: r.left + el.clientLeft, t: r.top + el.clientTop, r: r.left + el.clientLeft + el.clientWidth, b: r.top + el.clientTop + el.clientHeight };
      let cut: Text | null = null;
      for (const n of textNodes(el)) {
        // Text inside a visually hidden element is meant to be cut (rendered() leaves it out).
        if (!n.parentElement || !rendered(n.parentElement)) continue;
        if (overX && n.parentElement === el && cs.textOverflow !== "clip") { cut = n; break; }
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const tr of range.getClientRects()) {
          if (tr.width === 0 && tr.height === 0) continue;
          if ((overX && (tr.right > clip.r + 1 || tr.left < clip.l - 1)) || (overY && (tr.bottom > clip.b + 1 || tr.top < clip.t - 1))) { cut = n; break; }
        }
        if (cut) break;
      }
      if (!cut) continue;
      const full = norm((el as HTMLElement).innerText ?? el.textContent ?? "");
      if (!a.touch) {
        const holder = cut.parentElement?.closest("[title]");
        if (holder && norm(holder.getAttribute("title") ?? "").includes(full)) { readable++; continue; }
      }
      clipped.push(`${sig(el)} cuts off "${norm(cut.data).slice(0, 30)}" (${overX ? "sideways" : ""}${overX && overY ? ", " : ""}${overY ? "below" : ""})`);
    }
    notes.push(`${readable} clipped text(s) readable through a title${a.touch ? " (not counted: coarse pointer)" : ""}`);
    if (clipped.length > 0) problems.push(`${clipped.length} clipped text(s) with no way to read them${a.touch ? " (a title does not count with a coarse pointer)" : ""}: ${listed(clipped).join("; ")}`);
  } else if (a.check === 11) {
    const first = (sel: string): Element | null => {
      const all = [...document.querySelectorAll(sel)].filter(rendered);
      all.sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top);
      return all[0] ?? null;
    };
    let used = a.primary!;
    let el = first(used);
    if (!el) { used = a.fallback!; el = first(used); }
    if (!el) return { problems, notes, broken: `neither the primary selector ${a.primary} nor ${a.fallback} matches a rendered element` };
    const top = el.getBoundingClientRect().top + window.scrollY;
    const vh = a.viewport!.height;
    notes.push(`primary ${used} at ${round(top)}px of ${vh}px`);
    if (top / vh > a.chromeMax! + 1e-9) {
      problems.push(`the chrome above ${used} takes ${round(top)}px, ${round((top / vh) * 100)}% of the ${vh}px viewport height, over chrome_max_fraction_phone (${round(a.chromeMax! * 100)}%)`);
    }
  }
  return { problems, notes, broken: null };
}

/** The probe's arguments for one check at one size, every number from C9. */
function argsFor(view: View, n: GeometryCheck, size: string): ProbeArgs {
  const touch = inputs.sizes[size].touch;
  const viewport = { width: inputs.sizes[size].width, height: inputs.sizes[size].height };
  const num = (name: string) => threshold(name) as number;
  switch (n) {
    case 2: return {
      check: 2, touch, targetMin: num("target_min_px"), gapMin: num("target_gap_px"), inlineMin: num("exception_rules.inline-link.min_px"),
      equivalent: view.exceptions.filter((e) => e.check === 2 && e.rule === "equivalent").map((e) => ({ selector: e.selector, mirror: e.mirror })),
    };
    case 3: return { check: 3, touch, textMinRem: num("text_min_rem"), ...(touch ? { controlMinPx: num("control_text_min_px_touch") } : {}) };
    case 4: return { check: 4, touch, stickyMax: num(`sticky_max_fraction.${size}`), viewport };
    case 9: return { check: 9, touch, overlapExempt: CHECK9_EXEMPT };
    case 10: return { check: 10, touch };
    case 11: return { check: 11, touch, chromeMax: num("chrome_max_fraction_phone"), primary: view.primary, fallback: PRIMARY_FALLBACK, viewport };
  }
}

// ---------- loading a page state ----------

/** Waits for the page to settle: load, then network quiet for a moment (at most 5 s: some pages poll), then fonts. */
async function open(page: Page, base: string, ps: PageState): Promise<void> {
  await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function staticStates(v: View): PageState[] {
  return (v.page_states ?? []).filter((ps) => ps.clock === "static");
}

// ---------- the checks: one test per view, check and size ----------

for (const view of inputs.views.filter((v) => v.kind === "route")) {
  for (const n of GEOMETRY_CHECKS.filter((c) => view.checks.includes(c))) {
    const check = `check-${n}`;
    for (const size of sizesFor(view, n)) {
      if (!PROJECT_SIZES.includes(size)) throw new Error(`${view.id} ${check} runs at ${size}, which is not a project of the sandbox config`);
      if (n === 11 && size !== "phone") throw new Error(`${view.id} check-11 runs at ${size}, but C9 holds a chrome fraction for phone only`);
      const run = { view: view.id, check, size: size as SizeId, scheme: null };
      known.plan(run);

      test(`${view.id} ${check} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
        skipForNullThresholds(testInfo, thresholdNames(n, size), threshold, { known, run });
        const { url: base, field } = urlForKind(state, view.kind);
        if (base === null) {
          const f = known.expected(run);
          testInfo.annotations.push({
            type: NOT_SERVED,
            description: `the state file's ${field} is null (sandbox-viewer-guide serves it)${f ? `; ${path.relative(process.cwd(), f.file)} is left unjudged` : "; no known-failure file is left unjudged"}`,
          });
          test.skip(true, `the instance serves no ${view.kind} (state file ${field} is null); skipped, never counted as holding`);
          return;
        }
        const states = staticStates(view);
        for (const ps of view.page_states ?? []) {
          if (ps.clock !== "static") testInfo.annotations.push({ type: "page-state-skipped", description: `${ps.key} is clock: ${ps.clock}` });
        }
        expect(states.length, `${view.id} has no page state marked clock: static`).toBeGreaterThan(0);
        const args = argsFor(view, n, size);
        const r = await known.run(run, async () => {
          const problems: string[] = [];
          for (const ps of states) {
            await open(page, base, ps);
            const res = await page.evaluate(probe, args);
            if (res.broken) throw new Error(`${view.id} ${check} at ${size}, ${ps.name}: ${res.broken}`);
            for (const note of res.notes) testInfo.annotations.push({ type: "measured", description: `${ps.name}: ${note}` });
            problems.push(...res.problems.map((p) => `${ps.name}: ${p}`));
          }
          if (problems.length > 0) throw new CheckFailure(`${view.id} ${check} at ${size} does not hold:\n  ${problems.join("\n  ")}`);
        });
        if (r.status === "expected-failure") {
          testInfo.annotations.push({ type: EXPECTED_FAILURE, description: `${path.relative(process.cwd(), r.file)} :: ${view.id} ${check} at ${size}` });
        }
      });
    }
  }
}

// ---------- the geometry C8 files, judged when this file loads ----------

/**
 * The rules a geometry C8 file must meet beyond its schema: one of the six checks, scheme null, a fix
 * story the story names (or intake), and every listed size planned by the registration above. Returns
 * one line per problem.
 */
export function geometryFileProblems(kf: KnownFailures, views: readonly string[] = C1_VIEWS): string[] {
  const out: string[] = [];
  const checks = GEOMETRY_CHECKS.map((n) => `check-${n}`);
  for (const f of kf.files.values()) {
    const name = path.relative(process.cwd(), f.file) || f.file;
    if (!checks.includes(f.check)) out.push(`${name}: geometry runs checks 2, 3, 4, 9, 10 and 11, not ${f.check}`);
    if (!GEOMETRY_FIX_STORIES.includes(f.fix_story)) out.push(`${name}: fix_story ${JSON.stringify(f.fix_story)} is not ${GEOMETRY_FIX_STORIES.join(", ")}`);
    if (f.scheme !== null) out.push(`${name}: geometry runs once per size, not per colour scheme; scheme must be null`);
  }
  out.push(...kf.unplanned(views));
  return out;
}

// At load, in every project and under any --grep, --grep-invert or --project filter: a stale or
// malformed file fails the run before any test (outline risk 14).
{
  const problems = geometryFileProblems(known);
  if (problems.length > 0) throw new Error(`the geometry known-failure files do not hold:\n  ${problems.join("\n  ")}`);
}

// ---------- the probe on planted markup (desktop project only) ----------

test.describe("geometry probe (unit)", { tag: "@desktop" }, () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "unit tests run once, in the desktop project");
  });

  /** Keeps a planted argument object's literal check number. */
  const typed = (x: ProbeArgs): ProbeArgs => x;
  // Every number below is read from C9; the markup sizes are derived from those numbers.
  const MIN = () => threshold("target_min_px") as number;
  const GAP = () => threshold("target_gap_px") as number;
  const INLINE = () => threshold("exception_rules.inline-link.min_px") as number;
  const page2 = (equivalent: { selector: string; mirror: string }[] = []): ProbeArgs => ({ check: 2, touch: true, targetMin: MIN(), gapMin: GAP(), inlineMin: INLINE(), equivalent });

  /** Planted markup; `style` is a stylesheet of the planted document (no inline style attribute). */
  async function plant(page: Page, css: string, body: string): Promise<void> {
    await page.setContent(`<!doctype html><html><head><style>body{margin:0}${css}</style></head><body>${body}</body></html>`);
  }

  test("check 2: a control at the minimum holds; one under it, or too close to its neighbour, fails", async ({ page }) => {
    const m = MIN();
    const g = GAP();
    await plant(page, `.b{display:block;width:${m}px;height:${m}px;margin:0 0 ${g}px;padding:0;border:0}.s{display:block;width:${m - 1}px;height:${m}px;padding:0;border:0}`,
      `<button class="b">A</button><button class="b">B</button>`);
    expect((await page.evaluate(probe, page2())).problems).toEqual([]);
    await plant(page, `.b{display:block;width:${m}px;height:${m}px;margin:0;padding:0;border:0}`, `<button class="b">A</button><button class="b">B</button>`);
    expect((await page.evaluate(probe, page2())).problems).toEqual([expect.stringMatching(/1 pair\(s\) of neighbouring controls under target_gap_px: button\.b and button\.b 0px apart/)]);
    await plant(page, `.s{display:block;width:${m - 1}px;height:${m}px;padding:0;border:0}`, `<button class="s">A</button>`);
    expect((await page.evaluate(probe, page2())).problems).toEqual([expect.stringMatching(/1 control\(s\) under the minimum: button\.s/)]);
    // Sub-pixel tolerance is one layout unit (1/64 px), so 0.4 px under the minimum or gap fails.
    await plant(page, `.s{display:block;width:${m - 0.4}px;height:${m}px;padding:0;border:0}`, `<button class="s">A</button>`);
    expect((await page.evaluate(probe, page2())).problems, "0.4 px under target_min_px width").toEqual([expect.stringMatching(/1 control\(s\) under the minimum: button\.s/)]);
    await plant(page, `.s{display:block;width:${m}px;height:${m - 0.4}px;padding:0;border:0}`, `<button class="s">A</button>`);
    expect((await page.evaluate(probe, page2())).problems, "0.4 px under target_min_px height").toEqual([expect.stringMatching(/1 control\(s\) under the minimum: button\.s/)]);
    await plant(page, `.b{display:block;width:${m}px;height:${m}px;margin:0 0 ${g - 0.4}px;padding:0;border:0}`, `<button class="b">A</button><button class="b">B</button>`);
    expect((await page.evaluate(probe, page2())).problems, "0.4 px under target_gap_px").toEqual([expect.stringMatching(/1 pair\(s\) of neighbouring controls under target_gap_px/)]);
  });

  test("check 2, inline-link rule: a link inside a sentence takes the inline minimum; a link alone in its block is standalone", async ({ page }) => {
    const i = INLINE();
    // Line height of the inline minimum: the link's box is its font's content area, under the line box.
    await plant(page, `p{font-size:${i}px;line-height:${i * 2}px;margin:0}a{font-size:${i}px}`,
      `<p>Read <a href="#x">the whole record of this snapshot</a> before you act.</p>`);
    const inSentence = await page.evaluate(probe, page2());
    expect(inSentence.notes).toContainEqual(expect.stringMatching(/0 standalone control\(s\) at target_min_px, 1 inline link\(s\)/));
    await plant(page, `td{font-size:${i}px}`, `<table><tr><td><a href="#x">Open</a></td></tr></table>`);
    const alone = await page.evaluate(probe, page2());
    expect(alone.notes).toContainEqual(expect.stringMatching(/1 standalone control\(s\) at target_min_px, 0 inline link\(s\)/));
    expect(alone.problems).toEqual([expect.stringMatching(/1 control\(s\) under the minimum: a /)]);
    // Separators are not a sentence: links divided by a middle dot stay standalone.
    await plant(page, "", `<p><a href="#a">One</a> · <a href="#b">Two</a></p>`);
    expect((await page.evaluate(probe, page2())).notes).toContainEqual(expect.stringMatching(/2 standalone control\(s\) at target_min_px, 0 inline link\(s\)/));
    // A multi-line wrapped inline link is measured per getClientRects() fragment, not by its taller union box.
    await plant(page, `p{width:${i * 6}px;font-size:${Math.floor(i * 0.58)}px;line-height:${Math.floor(i * 0.7)}px;margin:0}a{font-size:inherit}`,
      `<p>Read <a href="#x">the full record of this snapshot across several wrapped lines</a> before acting.</p>`);
    const wrappedRect = await page.locator("a").evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, n: el.getClientRects().length }; });
    expect(wrappedRect.n, "wrapped over multiple lines").toBeGreaterThan(1);
    expect(wrappedRect.w, "union box width is over inlineMin").toBeGreaterThanOrEqual(i);
    expect(wrappedRect.h, "union box height is over inlineMin").toBeGreaterThanOrEqual(i);
    expect((await page.evaluate(probe, page2())).problems, "short line fragments fail").toEqual([expect.stringMatching(/1 control\(s\) under the minimum: inline link a /)]);
    // A wrapped inline link whose every fragment meets inlineMin holds.
    await plant(page, `p{width:${i * 10}px;font-size:${i}px;line-height:${i * 2}px;margin:0}a{font-size:${i}px}`,
      `<p>Read <a href="#x">the whole record of this snapshot</a> before acting.</p>`);
    const tallWrapped = await page.locator("a").evaluate((el) => el.getClientRects().length);
    expect(tallWrapped, "tall inline link wraps").toBeGreaterThan(1);
    expect((await page.evaluate(probe, page2())).problems, "every fragment meets inlineMin").toEqual([]);
  });

  test("check 2, equivalent: the excepted targets are not measured, the mirror is measured at the minimum, and a missing mirror fails", async ({ page }) => {
    const m = MIN();
    const g = GAP();
    const css = `.ov-box{position:absolute;width:4px;height:4px;padding:0;border:0}.ov{position:relative;height:${m}px}.items-scroll{margin-top:${g * 2}px}.item-ref{display:block;width:${m}px;height:${m}px;padding:0;border:0}.item-ref.small{height:${m / 2}px}`;
    const eq = [{ selector: ".ov-box", mirror: ".items-scroll .item-ref" }];
    await plant(page, css, `<div class="ov"><button class="ov-box">1</button><button class="ov-box">2</button></div><div class="items-scroll"><button class="item-ref">C1</button></div>`);
    const held = await page.evaluate(probe, page2(eq));
    expect(held.problems).toEqual([]);
    expect(held.notes).toContainEqual(expect.stringMatching(/equivalent \.ov-box: on the page; mirror \.items-scroll \.item-ref: 1 measured/));
    expect((await page.evaluate(probe, page2())).problems, "without the exception the tiny overlay boxes fail").toContainEqual(expect.stringMatching(/under the minimum: .*button\.ov-box/));
    await plant(page, css, `<div class="ov"><button class="ov-box">1</button></div><div class="items-scroll"><button class="item-ref small">C1</button></div>`);
    expect((await page.evaluate(probe, page2(eq))).problems).toEqual([expect.stringMatching(/under the minimum: mirror button\.item-ref\.small/)]);
    await plant(page, css, `<div class="ov"><button class="ov-box">1</button></div>`);
    expect((await page.evaluate(probe, page2(eq))).problems).toEqual([expect.stringMatching(/\.ov-box is excepted as equivalent, but its mirror \.items-scroll \.item-ref matches no rendered control/)]);
  });

  test("check 3: text under text_min_rem fails; a small text field fails on touch only", async ({ page }) => {
    const rem = threshold("text_min_rem") as number;
    const field = threshold("control_text_min_px_touch") as number;
    const args = (touch: boolean): ProbeArgs => ({ check: 3, touch, textMinRem: rem, controlMinPx: field });
    await plant(page, `.ok{font-size:${rem}rem}input{font-size:${field}px}`, `<p class="ok">Fine print</p><input aria-label="Search">`);
    expect((await page.evaluate(probe, args(true))).problems).toEqual([]);
    await plant(page, `.tiny{font-size:${rem * 0.9}rem}`, `<p class="tiny">Too small</p>`);
    expect((await page.evaluate(probe, args(false))).problems).toEqual([expect.stringMatching(/1 text run\(s\) under text_min_rem .*p\.tiny/)]);
    await plant(page, `input{font-size:${field - 1}px}`, `<input aria-label="Search">`);
    expect((await page.evaluate(probe, args(true))).problems).toEqual([expect.stringMatching(/1 form control\(s\) under control_text_min_px_touch/)]);
    expect((await page.evaluate(probe, args(false))).problems).toEqual([]);
  });

  test("check 4: a sticky column fails at a zero fraction and is bounded by the tablet fraction", async ({ page }) => {
    const tablet = threshold("sticky_max_fraction.tablet") as number;
    const phone = threshold("sticky_max_fraction.phone") as number;
    const viewport = page.viewportSize()!;
    const vw = viewport.width;
    const css = (w: number) => `th{position:sticky;left:0;width:${w}px;min-width:${w}px;max-width:${w}px;padding:0;box-sizing:border-box}table{border-collapse:collapse}td{padding:0}`;
    const html = `<table><tr><th scope="row">Row</th><td>Cell</td></tr></table>`;
    await plant(page, css(Math.floor(vw * tablet) - 2), html);
    expect((await page.evaluate(probe, typed({ check: 4, touch: true, stickyMax: tablet, viewport }))).problems).toEqual([]);
    expect((await page.evaluate(probe, typed({ check: 4, touch: true, stickyMax: phone, viewport }))).problems).toEqual([expect.stringMatching(/table has a sticky column \(th, 1 cell\(s\)\)/)]);
    await plant(page, css(Math.ceil(vw * tablet) + 2), html);
    expect((await page.evaluate(probe, typed({ check: 4, touch: true, stickyMax: tablet, viewport }))).problems).toEqual([expect.stringMatching(/over sticky_max_fraction/)]);
  });

  test("check 9: overlapping controls fail; nested ones, .ov-box and controls clipped out of view do not; it measures at scroll position 0", async ({ page }) => {
    const args: ProbeArgs = { check: 9, touch: true, overlapExempt: ".ov-box" };
    await plant(page, ".w{position:relative;height:60px}.a,.b{position:absolute;top:0;width:30px;height:30px;padding:0;border:0}.a{left:0}.b{left:15px}", `<div class="w"><button class="a">A</button><button class="b">B</button></div>`);
    expect((await page.evaluate(probe, args)).problems).toEqual([expect.stringMatching(/1 overlapping pair\(s\): button\.a "A" and button\.b "B" overlap by 15x30/)]);
    await plant(page, ".w{position:relative;height:60px}.ov-box{position:absolute;top:0;width:30px;height:30px}.ov-box+.ov-box{left:15px}", `<div class="w"><button class="ov-box">1</button><button class="ov-box">2</button></div>`);
    expect((await page.evaluate(probe, args)).problems).toEqual([]);
    await plant(page, "", `<a href="#x"><span role="button">Inner</span> card</a>`);
    expect((await page.evaluate(probe, args)).problems).toEqual([]);
    // A control scrolled out of its container is clipped away, not compared with what lies beside it.
    await plant(page, ".row{display:flex;align-items:flex-start}.sc{flex:none;width:100px;overflow-x:auto;white-space:nowrap}.wide{display:inline-block;width:100px;height:10px}.side{flex:none}",
      `<div class="row"><div class="sc"><span class="wide"></span><button class="hid">Far</button></div><button class="side">Side</button></div>`);
    expect((await page.evaluate(probe, args)).problems).toEqual([]);
    // A sticky header over content: measured with the page at the top, where it covers nothing.
    await plant(page, "header{position:sticky;top:0;height:50px}header a{display:block;height:50px}main{padding-top:270px;height:3000px}main a{display:block;height:20px}",
      `<header><a href="#top">Top</a></header><main><a href="#x">First</a></main>`);
    await page.evaluate(() => window.scrollTo(0, 300));
    expect((await page.evaluate(probe, args)).problems).toEqual([]);
  });

  test("check 10: clipped text fails on touch; at a fine pointer a title with the full text makes it pass", async ({ page }) => {
    const css = ".c{width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}";
    await plant(page, css, `<div class="c" title="A very long route name">A very long route name</div>`);
    expect((await page.evaluate(probe, typed({ check: 10, touch: true }))).problems).toEqual([expect.stringMatching(/1 clipped text\(s\) with no way to read them \(a title does not count/)]);
    expect((await page.evaluate(probe, typed({ check: 10, touch: false }))).problems).toEqual([]);
    await plant(page, css, `<div class="c" title="A very long">A very long route name</div>`);
    expect((await page.evaluate(probe, typed({ check: 10, touch: false }))).problems, "a title without the full text").toHaveLength(1);
    await plant(page, css, `<div class="c">A very long route name</div>`);
    expect((await page.evaluate(probe, typed({ check: 10, touch: false }))).problems).toHaveLength(1);
    await plant(page, css, `<p>Short <span class="sr">screen reader text that is long</span></p>`);
    expect((await page.evaluate(probe, typed({ check: 10, touch: true }))).problems, "visually hidden text").toEqual([]);
    // The app's .sr-only on a table caption: a caption's box ignores the one-pixel width, so the clip is what hides it.
    await plant(page, css, `<table><caption class="sr">Members of crawl set worstcase signed out</caption><tr><td>x</td></tr></table>`);
    expect((await page.evaluate(probe, typed({ check: 10, touch: true }))).problems, "a visually hidden caption").toEqual([]);
  });

  test("check 11: the chrome above the primary content is bounded by chrome_max_fraction_phone; the fallback is used when primary is absent", async ({ page }) => {
    const f = threshold("chrome_max_fraction_phone") as number;
    const viewport = page.viewportSize()!;
    const vh = viewport.height;
    const args: ProbeArgs = { check: 11, touch: true, chromeMax: f, primary: ".primary", fallback: PRIMARY_FALLBACK, viewport };
    await plant(page, `header{height:${Math.floor(vh * f) - 2}px}.primary{height:10px}`, `<header>Chrome</header><main id="main"><div class="primary">P</div></main>`);
    expect((await page.evaluate(probe, args)).problems).toEqual([]);
    await plant(page, `header{height:${Math.ceil(vh * f) + 2}px}.primary{height:10px}`, `<header>Chrome</header><main id="main"><div class="primary">P</div></main>`);
    expect((await page.evaluate(probe, args)).problems).toEqual([expect.stringMatching(/the chrome above \.primary takes/)]);
    await plant(page, `header{height:10px}`, `<header>Chrome</header><main id="main"><p>Empty</p></main>`);
    expect((await page.evaluate(probe, args)).notes).toEqual([expect.stringMatching(new RegExp(`primary ${PRIMARY_FALLBACK} at`))]);
    await plant(page, "", `<p>Nothing</p>`);
    expect((await page.evaluate(probe, args)).broken).toMatch(/neither the primary selector/);
  });

  test("the geometry file rules (judged at load): a stale size, a check geometry does not run, a scheme and an unnamed story are each named", ({}, testInfo) => {
    expect(geometryFileProblems(known), "the real geometry files").toEqual([]);
    const root = testInfo.outputPath("known-failures");
    fs.mkdirSync(path.join(root, "geometry"), { recursive: true });
    const file = (view: string, check: string, sizes: string[], extra: object = {}) => ({
      schema: 1, family: "geometry", view, check, sizes, scheme: null, fix_story: "mobile-foundation", recorded: "2026-12-02", note: "planted", ...extra,
    });
    const files: Record<string, object> = {
      "home.check-2.json": file("home", "check-2", ["phone", "desktop"]),
      "home.check-1.json": file("home", "check-1", ["phone"]),
      "set.check-3.json": file("set", "check-3", ["phone"], { scheme: "dark" }),
      "features.check-9.json": file("features", "check-9", ["phone"], { fix_story: "viewer-fixes" }),
      "home.check-4.json": file("home", "check-4", ["phone"]),
      "viewer-graph.check-2.json": file("viewer-graph", "check-2", ["phone"]),
    };
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(root, "geometry", name), JSON.stringify(body));
    const kf = new KnownFailures("geometry", root, { isFailure: isCheckFailure });
    for (const p of known.planned) kf.plan(p);
    expect(geometryFileProblems(kf)).toEqual(expect.arrayContaining([
      expect.stringMatching(/home\.check-2\.json lists desktop, where no check of home check-2 is planned/),
      expect.stringMatching(/home\.check-1\.json: geometry runs checks 2, 3, 4, 9, 10 and 11, not check-1/),
      expect.stringMatching(/set\.check-3\.json: geometry runs once per size, not per colour scheme/),
      expect.stringMatching(/features\.check-9\.json: fix_story "viewer-fixes" is not/),
      expect.stringMatching(/home\.check-4\.json lists phone, where no check of home check-4 is planned/),
      expect.stringMatching(/viewer-graph\.check-2\.json lists phone, where no check of viewer-graph check-2 is planned/),
    ]));
  });

  test("the plan: one test per route view, check and size, sizes from C9, viewer/guide skipped, check 4 throws on missing key", () => {
    const planned = known.planned;
    expect(planned.every((p) => p.scheme === null)).toBe(true);
    for (const view of inputs.views) {
      if (view.kind !== "route") {
        expect(planned.filter((p) => p.view === view.id), `${view.id} (${view.kind}) is owned by viewer-guide`).toEqual([]);
        continue;
      }
      for (const n of GEOMETRY_CHECKS) {
        const runs = planned.filter((p) => p.view === view.id && p.check === `check-${n}`).map((p) => p.size);
        if (!view.checks.includes(n)) { expect(runs, `${view.id} check-${n}`).toEqual([]); continue; }
        const want = n === 3 ? view.sizes : inputs.thresholds.check_sizes[`check-${n}`];
        expect(runs.sort(), `${view.id} check-${n}`).toEqual([...want].sort());
      }
    }
    const badView: View = { ...inputs.views[0], id: "flows-table", check_sizes: { ...inputs.views[0].check_sizes, "check-4": ["phone", "desktop"] } };
    expect(() => sizesFor(badView, 4)).toThrow(/flows-table check-4 runs at desktop, which has no sticky_max_fraction key/);
  });
});
