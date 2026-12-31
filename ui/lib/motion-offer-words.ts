// The motion offer page's words (design brief motion-offer-page §10): budget rule ids, the fields a kind was detected
// from and an option's spec, said in plain words. Pure (no reads), shared by the server page and its client parts.
// Every value that comes from Q7, Q8 or the catalogue is returned as a string for React to render as text.

/** Budget rule ids (budget.json) in words; an id this table does not know is shown as itself. */
const RULE_WORDS: Record<string, string> = {
  "max-duration": "longer than 320 ms",
  "max-travel": "moves more than 4 px",
  "scale-range": "scales past 0.95-1.05",
  properties: "animates other properties",
  "no-keyframes": "uses keyframes",
  "no-view-transitions": "uses view transitions or smooth scrolling",
  "no-rotate-skew-3d": "rotates, skews or uses 3D",
  "hover-media": "hovers where a pointer cannot",
  "reduced-motion": "no reduced-motion fallback",
};

export function ruleWords(trips: readonly string[]): string {
  return trips.map((t) => RULE_WORDS[t] ?? t).join(", ");
}

const states = (n: number) => `${n} ${n === 1 ? "state" : "states"}`;
/** Each reason a kind is offered, in words; several Q8 `from[].field` ids can share one reason. */
const REASONS: Record<string, (n: number) => string> = {
  buttons: (n) => `buttons on ${states(n)} (the contrast pass did not run, so both button kinds are offered)`,
  primary: (n) => `the contrast pass found a primary-styled action on ${states(n)}`,
  outline: (n) => `buttons with no primary style in the first screen on ${states(n)}`,
  links: (n) => `links outside navigation on ${states(n)}`,
  tabs: (n) => `tabs or navigation on ${states(n)}`,
  menus: (n) => `menus or dialogs on ${states(n)}`,
  form: (n) => `a form with a submit on ${states(n)}`,
  rows: (n) => `6 or more controls in one group on ${states(n)}`,
  pages: (n) => `the crawl found ${states(n)}`,
  judge: () => "the UI judge named this kind",
};
/** Q8 `from[].field` -> its reason (docs/motion-offer.md, "Kinds and the field each comes from"). */
const FIELD_REASON: Record<string, string> = {
  "Control.role=button": "buttons",
  "contrast.json ActionFill": "primary",
  "Control.role=button named in no ActionFill": "outline",
  "Control.role=link outside nav": "links",
  "Control.role=tab": "tabs",
  "State.selectedTabs": "tabs",
  "Control.navLandmark": "tabs",
  "Control.role=menuitem": "menus",
  "Control.inDialog": "menus",
  "State.dialogs": "menus",
  "Control.role=textbox, form-submit": "form",
  "Control.groupId": "rows",
  "graph.states": "pages",
  "tools-judge catalogueKind": "judge",
};

/** Why a kind is offered, in words: one phrase per reason (the largest count wins), or "you asked for it". */
export function whyOffered(from: readonly { field: string; states: number }[]): string {
  if (from.length === 0) return "you asked for it (--kinds)";
  const order: string[] = [];
  const most = new Map<string, number>();
  for (const f of from) {
    const reason = Object.hasOwn(FIELD_REASON, f.field) ? FIELD_REASON[f.field] : `other:${f.field}`;
    if (!most.has(reason)) order.push(reason);
    most.set(reason, Math.max(most.get(reason) ?? 0, f.states));
  }
  return order.map((r) => (REASONS[r] ? REASONS[r](most.get(r) ?? 0) : `a stored field on ${states(most.get(r) ?? 0)} (see Source)`)).join("; ");
}

/** A long linear() easing is shown short, with the full value for screen readers right after it. */
export function easingShown(easing: string): { shown: string; full: string | null } {
  if (/^linear\(/.test(easing) && easing.length > 24) return { shown: "linear(spring)", full: easing };
  return { shown: easing, full: null };
}

/** The spec line's parts after the easing: travel, scale and properties. */
export function specRest(spec: { travelPx: number; scale: [number, number] | null; properties: readonly string[] }): string {
  const parts = [`${spec.travelPx} px`, spec.scale ? `scale ${spec.scale[0]}-${spec.scale[1]}` : "no scale"];
  if (spec.properties.length > 0) parts.push(spec.properties.join(", "));
  return parts.join(" · ");
}

/** A panel mean (0 to 10) as the page shows it: up to one decimal where it has one, two where it needs them. */
export function panelShown(mean: number): string {
  return String(Math.round(mean * 100) / 100);
}

/** The roles a pick may be made as (Q7 pickedBy), in the order the select lists them. */
export const PICK_ROLES = ["owner", "client", "user", "team"] as const;
export type PickRole = (typeof PICK_ROLES)[number];
