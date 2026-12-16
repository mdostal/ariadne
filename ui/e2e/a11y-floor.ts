// The a11y floor of pass 3, measured in the page (e2e/a11y-floor.spec.ts, and the pass-3 build's own
// screenshots). One function, run in the browser, so the spec and any script count the same way:
//
// - overflow: how many CSS px the document is wider than the viewport (0 is the floor: no sideways scroll);
// - targets: every visible link, button, field, select, summary and ARIA control whose box is smaller than
//   `minTarget` in either direction. A checkbox or radio counts its label. Two kinds are left out, as WCAG
//   2.5.8 leaves them out: a link inside a sentence (display inline, with text of its own block around
//   it), and a control drawn 1 px or less (visually hidden, such as a skip target or an sr-only field);
// - `exempt`: selectors the caller leaves out, each with its reason in the caller;
// - fields: every visible text field and select whose font is under `minFieldPx` (16 on a touch screen:
//   iOS zooms into a smaller field on focus).
export interface FloorReport {
  overflow: number;
  targets: { what: string; w: number; h: number }[];
  fields: { what: string; px: number }[];
}

export function measureFloor(arg: { minTarget: number; minFieldPx: number; exempt?: string[] }): FloorReport {
  const { minTarget, minFieldPx } = arg;
  const exempt = (arg.exempt ?? []).join(", ");
  const describe = (el: Element): string => {
    const name = (el.getAttribute("aria-label") ?? (el as HTMLElement).innerText ?? el.getAttribute("value") ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
    const cls = typeof (el as HTMLElement).className === "string" && (el as HTMLElement).className ? `.${(el as HTMLElement).className.trim().split(/\s+/).join(".")}` : "";
    return `${el.tagName.toLowerCase()}${cls} "${name}"`;
  };
  const visible = (el: Element): boolean => {
    if ((el as HTMLElement).closest("[inert]")) return false;
    // Content of a closed <details> keeps a layout box in Chromium but is not rendered.
    if (!el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true, opacityProperty: false })) return false;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none") return false;
    return el.getClientRects().length > 0;
  };
  const inText = (el: Element): boolean => {
    if (getComputedStyle(el).display !== "inline") return false;
    let block: Element | null = el.parentElement;
    while (block && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
    if (!block) return false;
    const own = (el.textContent ?? "").trim().length;
    const all = (block.textContent ?? "").replace(/\s+/g, " ").trim().length;
    return all > own + 2;
  };
  const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
  const targets: FloorReport["targets"] = [];
  const sel = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="checkbox"], [role="radio"], [role="link"]';
  for (const el of Array.from(document.querySelectorAll(sel))) {
    if (!visible(el)) continue;
    if (exempt && el.matches(exempt)) continue;
    let box = el.getBoundingClientRect();
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      const label = el.closest("label") ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
      if (label) box = label.getBoundingClientRect();
    }
    if (box.width <= 1 || box.height <= 1) continue;
    if (el.tagName === "A" && inText(el)) continue;
    if (Math.min(box.width, box.height) + 0.5 < minTarget) targets.push({ what: describe(el), w: Math.round(box.width), h: Math.round(box.height) });
  }
  const fields: FloorReport["fields"] = [];
  for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
    if (el instanceof HTMLInputElement && ["checkbox", "radio", "hidden", "range", "color", "file", "submit", "button", "reset", "image"].includes(el.type)) continue;
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px + 0.01 < minFieldPx) fields.push({ what: describe(el), px });
  }
  return { overflow, targets, fields };
}
