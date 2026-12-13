// The types of `ariadne parity` (docs/parity.md): what a source scan finds, the register of features
// with permanent ids, and the sign-offs that let one go.

export const INVENTORY_VERSION = 1;
export const REGISTER_VERSION = 1;

export type ItemKind =
  /** A route a person can open (a page file of the app). */
  | 'page'
  /** A route that some live link, menu or redirect leads to: the page has a way in. */
  | 'door'
  /** A server function or HTTP endpoint that live code calls. */
  | 'call'
  /** Something a person operates: button, link, field, menu entry. */
  | 'control'
  /** The set of choices one list offers (tabs, options, modes). */
  | 'choices';

/** One thing the scan found in live code (code some page reaches). Paths are relative to the app. */
export interface Item {
  kind: ItemKind;
  /** page/door: the route. call: the function or endpoint. control/choices: the label, or what stands in for it. */
  name: string;
  file: string;
  line: number;
  /** The component or function it sits in. */
  symbol: string;
  /** Every label variant ("Save", "Saving…"). Empty when the source names none. */
  labels: string[];
  /** control: the element (`button`, `a`, `Button`) or `entry` for one built from a data object. */
  element: string;
  /** control: the handler as written, whitespace folded. */
  handler: string;
  /** control: where a link leads, with its query. */
  target: string | null;
  /** control: the server calls pressing it can lead to, as far as the source shows. */
  calls: string[];
  /** choices: each choice. */
  choices: string[];
  /** Index into Inventory.routeSets: the pages that reach this code. */
  routes: number;
  /** A control that only closes or leaves something ("Cancel", "Close"): its loss is not a feature loss. */
  dismiss: boolean;
  /** The handler is there and does nothing. */
  noop: boolean;
  /** No static label, no call and no link: cannot be told apart reliably. */
  unnamed: boolean;
}

export interface Inventory {
  version: number;
  app: string;
  /** The commit of the checkout, or null outside git. */
  commit: string | null;
  /** True when the checkout had uncommitted changes. */
  dirty: boolean;
  /** Switches the scan took as on or off. */
  assumed: Record<string, boolean>;
  scannedAt: string;
  routeSets: string[][];
  /** `source -> destination` of redirects the source declares. */
  redirects: { source: string; destination: string }[];
  /** HTTP endpoints the app itself serves: `METHOD /api/x/*`. */
  endpoints: string[];
  items: Item[];
  stats: ScanStats;
}

export interface ScanStats {
  files: number;
  liveFiles: number;
  pages: number;
  /** Files with controls that no page reaches: their controls are not in `items`. */
  deadFiles: string[];
  /** Imports that looked local and did not resolve. */
  unresolved: string[];
}

export interface Feature extends Omit<Item, 'routes'> {
  /** Permanent: assigned once, kept through moves and renames. */
  id: string;
  routes: string[];
  /** The named feature group this belongs to, when a map was given. */
  group: string | null;
  area: string | null;
}

export interface Register {
  version: number;
  name: string;
  app: string;
  commit: string | null;
  updatedAt: string;
  redirects: { source: string; destination: string }[];
  endpoints: string[];
  features: Feature[];
}

/** Names for the machine-made features: each group claims source places (`file` or `file:line`). */
export interface FeatureMap {
  groups: { id: string; name: string; area?: string | null; source: string[] }[];
}

export interface Decision {
  /** A feature id, or a glob over ids (`campaigns.*`). */
  id?: string;
  /** Or every feature whose file matches this glob. */
  file?: string;
  kind?: ItemKind;
  status: 'removed' | 'moved' | 'merged' | 'accepted';
  /** moved / merged: what now does the job. Checked: it must be in the scan. */
  into?: { route?: string; call?: string; label?: string; file?: string };
  /** How many features the entry covers. Required for a glob, and whenever it covers more than one. */
  count?: number;
  reason: string;
  by: string;
  date?: string;
}

export interface DecisionsFile {
  decisions: Decision[];
}

/** Routes compare with every dynamic segment folded. */
export function foldRoute(route: string): string {
  const [path, query] = route.split('?');
  const p = path.replace(/\[\[?(\.\.\.)?[^\]]+\]\]?/g, (_m, rest) => (rest ? '**' : '*')).replace(/\/+$/, '') || '/';
  return query ? `${p}?${query}` : p;
}

/** True when a concrete or folded path can be served by a folded route. */
export function routeServes(route: string, path: string): boolean {
  const r = route.split('/').filter(Boolean);
  const p = path.split('?')[0].split('/').filter(Boolean);
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '**') return true;
    if (i >= p.length) return false;
    if (r[i] !== '*' && p[i] !== '*' && r[i] !== p[i]) return false;
  }
  return r.length === p.length;
}
