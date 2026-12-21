// VENDORED REFERENCE (test-only), copied verbatim below this header from
// ui/e2e/mobile/geometry-probe.ts on branch plan-ui-quality-passes (last changed by story integration-fixes-2: check 9 and fixed chrome),
// story clean-checks-geometry. Do not edit the copy: it is the reference that
// test/collector-quality-facts.test.ts holds src/browser/quality.js's probe() to (story
// quality-facts-collector, parity on checks 2, 9 and 10 at scroll 0). When the original changes,
// copy it again whole.
// ---------------------------------------------------------------------------------------------
// The geometry probe (story clean-checks-geometry): the one in-page definition of the deterministic
// "clean" checks 2, 3, 4, 9, 10 and 11, described in the header of geometry.spec.ts. It runs in the page and
// is self-contained (Playwright serialises it), so it imports nothing. geometry.spec.ts runs it on the route
// views; test/chart-site-quality.test.ts and test/guide-client-quality.test.ts (story viewer-guide-checks,
// planner decision 28) run the same function for checks 2 and 3 on the viewer and guide views, so a check
// of the same number means the same thing on every view. `within` (checks 2 and 3) narrows the measured
// part of the page to one element, for a view that is a card over someone else's page; the route views
// never set it.

/** The checks the probe measures. */
export type ProbeCheck = 2 | 3 | 4 | 9 | 10 | 11;

/** The C9 thresholds check 2 or check 3 reads at a size (`touch`: C15 touch of the size). */
export function sizeCheckThresholds(n: 2 | 3, touch: boolean): string[] {
  if (n === 2) return ["target_min_px", "target_gap_px", "exception_rules.inline-link.min_px"];
  return touch ? ["text_min_rem", "control_text_min_px_touch"] : ["text_min_rem"];
}

/**
 * The probe's arguments for check 2 or check 3 at a size, every number from C9 through `num` (a threshold
 * by the names sizeCheckThresholds gives), and for check 2 the view's `equivalent` exceptions (C1).
 */
export function sizeCheckArgs(n: 2 | 3, touch: boolean, num: (name: string) => number, equivalent: { selector: string; mirror: string }[] = []): ProbeArgs {
  if (n === 2) return { check: 2, touch, targetMin: num("target_min_px"), gapMin: num("target_gap_px"), inlineMin: num("exception_rules.inline-link.min_px"), equivalent };
  return { check: 3, touch, textMinRem: num("text_min_rem"), ...(touch ? { controlMinPx: num("control_text_min_px_touch") } : {}) };
}

export interface ProbeArgs {
  check: ProbeCheck;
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
  /** Checks 2 and 3: measure only inside the first element matching this selector (unset: the whole page). */
  within?: string;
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
  /** Checks 2 and 3 measure inside this element: `within`, else the body. */
  const scope: Element | null = a.within ? document.querySelector(a.within) : document.body;
  const controls = (): Element[] => [...(scope ?? document.body).querySelectorAll(INTERACTIVE)].filter((el) => rendered(el) && !offPage(el));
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

  if ((a.check === 2 || a.check === 3) && !scope) return { problems, notes, broken: `nothing on the page matches ${a.within}` };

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
    for (const n of textNodes(scope!)) {
      const p = n.parentElement;
      if (!p || !rendered(p)) continue;
      if (p.closest("script, style, noscript, template, option, optgroup")) continue;
      measured++;
      const fs = parseFloat(getComputedStyle(p).fontSize);
      if (fs + 0.01 < minPx) small.push(`${shape(p)} at ${round(fs)}px`);
    }
    const TEXT_ENTRY_SKIP = ["hidden", "checkbox", "radio", "range", "color", "file", "button", "submit", "reset", "image"];
    const fields = [...scope!.querySelectorAll("input, select, textarea")].filter((el) => rendered(el) && !(el instanceof HTMLInputElement && TEXT_ENTRY_SKIP.includes(el.type)));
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
    // Fixed chrome (integration-fixes-2): a control inside a position: fixed ancestor and an in-flow control
    // (neither fixed nor sticky) that it covers at scroll position 0 do not overlap when the page can scroll
    // the in-flow control to sit wholly on screen above it: some window scroll s, no more than the page
    // scrolls, puts the in-flow control's bottom at or above the fixed control's top and its top at or below
    // the window's top (a bottom bar whose height the page reserves). A fixed header over content at scroll 0,
    // or a bar the page cannot scroll past, still fails.
    const positionOf = (el: Element): "fixed" | "sticky" | "flow" => {
      let sticky = false;
      for (let p: Element | null = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        const pos = getComputedStyle(p).position;
        if (pos === "fixed") return "fixed";
        if (pos === "sticky") sticky = true;
      }
      return sticky ? "sticky" : "flow";
    };
    const root = document.scrollingElement ?? document.documentElement;
    const scrollRoom = Math.max(0, root.scrollHeight - root.clientHeight - window.scrollY);
    const items = controls()
      .filter((el) => el.closest(exempt) === null)
      .map(targetOf)
      .filter((el, i, all) => all.indexOf(el) === i)
      .map((el) => ({ el, box: visibleBox(el), pos: positionOf(el) }))
      .filter((x): x is { el: Element; box: Box; pos: "fixed" | "sticky" | "flow" } => x.box !== null);
    const scrollsClear = (x: (typeof items)[number], y: (typeof items)[number]): boolean => {
      const f = x.pos === "fixed" ? x : y.pos === "fixed" ? y : null;
      const c = f === x ? y : x;
      if (f === null || c.pos !== "flow") return false;
      return c.box.b - f.box.t <= Math.min(c.box.t, scrollRoom) + EPS;
    };
    const overlaps: string[] = [];
    let cleared = 0;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        if (nested(items[i].el, items[j].el)) continue;
        const x = items[i].box;
        const y = items[j].box;
        const w = Math.min(x.r, y.r) - Math.max(x.l, y.l);
        const h = Math.min(x.b, y.b) - Math.max(x.t, y.t);
        if (w > EPS && h > EPS) {
          if (scrollsClear(items[i], items[j])) cleared++;
          else overlaps.push(`${sig(items[i].el)} and ${sig(items[j].el)} overlap by ${round(w)}x${round(h)}`);
        }
      }
    }
    notes.push(`${items.length} interactive element(s) compared at scroll position 0 (${exempt} exempt)`);
    if (cleared > 0) notes.push(`${cleared} pair(s) under fixed chrome that the page scrolls clear`);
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
