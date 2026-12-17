// The Viewport compare URL (G1 brief view 3b, ui-viewport-compare):
//   /sets/<setId>/compare?snapshot=<snapshotId>&state=<stateId>[&scope=page][&curves=<name>][&cols=...][&pick.<snapshotId>=<stateId>]
// built in one place for the "Compare viewports" links (States table rows, State detail) and for the
// compare page's own links (chooser picks, the column picker, the view form). Pure: no reads, no React.
// Every value must already be checked against its allowlist by the caller (isSetId, isSnapshotId,
// isStateId, curvesParam, the scope values, parseCols, a pick among the column's same-route states);
// here they are only URL-encoded, never echoed as markup. Defaults ('fold', 'current', the default
// columns) are left out.
import type { Scope } from "@/lib/score-words";

export interface CompareQuery {
  snapshot: string;
  state: string;
  scope?: Scope;
  curves?: string;
  /** The serialized column choice (serializeCols); omitted or null for the default preset. */
  cols?: string | null;
  /** Several-matches columns: member snapshot id -> the picked state id. */
  picks?: Readonly<Record<string, string>>;
}

export const comparePath = (setId: string): string => `/sets/${encodeURIComponent(setId)}/compare`;

/** The query parameters of `q`, in a fixed order (picks by snapshot id), defaults left out. */
export function compareParams(q: CompareQuery): URLSearchParams {
  const p = new URLSearchParams();
  p.set("snapshot", q.snapshot);
  p.set("state", q.state);
  if (q.scope && q.scope !== "fold") p.set("scope", q.scope);
  if (q.curves && q.curves !== "current") p.set("curves", q.curves);
  if (q.cols) p.set("cols", q.cols);
  for (const snap of Object.keys(q.picks ?? {}).sort()) p.set(`pick.${snap}`, (q.picks as Record<string, string>)[snap]);
  return p;
}

export function compareHref(setId: string, q: CompareQuery): string {
  return `${comparePath(setId)}?${compareParams(q).toString()}`;
}
