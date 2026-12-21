// The snapshot tabs on the States table, App overview and App graph pages (story polish-non-motion: one
// component in place of three inline copies). The id is checked by the page before it is passed in, and is
// URL-encoded here. Each page keeps its own links: the States page carries the curves to App overview, App
// overview carries its view's query to both table tabs, the graph page carries nothing. `statesQuery` and
// `overviewQuery` are those query strings ("" or "?…"), built by the page from values it has checked. The
// current tab is marked by aria-current, as in SetTabs.
export function SnapshotTabs({ id, here, statesQuery = "", overviewQuery = "" }: {
  id: string;
  here: "states" | "overview" | "graph";
  statesQuery?: string;
  overviewQuery?: string;
}) {
  const enc = encodeURIComponent(id);
  return (
    <nav className="section-tabs" aria-label="Snapshot sections">
      <ul>
        <li>
          <a className="tab" href={`/snapshots/${enc}/states${statesQuery}`} aria-current={here === "states" ? "page" : undefined}>
            States
          </a>
        </li>
        <li>
          <a className="tab" href={`/snapshots/${enc}/overview${overviewQuery}`} aria-current={here === "overview" ? "page" : undefined}>
            App overview
          </a>
        </li>
        <li>
          <a className="tab" href={`/graph/${enc}`} aria-current={here === "graph" ? "page" : undefined}>
            Graph
          </a>
        </li>
      </ul>
    </nav>
  );
}
