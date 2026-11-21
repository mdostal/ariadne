// The home view (`/`). The "Crawl sets" heading stays a placeholder until ui-crawl-sets-list
// replaces this page with the crawl sets list (G1 brief, view 1a). Until then a plain Snapshots
// section lists every snapshot under the runs root, read through the server-only facade
// (listSnapshots(), C11): id, target and role, viewport, crawl status and state count
// (ui-read-lib-bridge). The Scores column and the curves line say only whether a snapshot is measured
// and which curves version grades it (loadScores/listCurves, metric-tree-rollup); no score values and
// no colour until ui-states-table. Every crawled value is rendered as a React text node.
import { listCurves, listSnapshots, loadScores, type SnapshotSummary } from "@/lib/read";

type Loaded = { kind: "ok"; snapshots: SnapshotSummary[] } | { kind: "unreadable" };

function load(): Loaded {
  try {
    return { kind: "ok", snapshots: listSnapshots() };
  } catch {
    // The runs root itself could not be read (listSnapshots skips bad snapshot directories).
    return { kind: "unreadable" };
  }
}

/**
 * The Scores cell: "not measured", "uncalibrated" (no curves selected), or the curves version that
 * grades it, plus "stale" when scores.json no longer matches the graph. A scores.json or curves file
 * that cannot be read shows "unavailable", never an error page.
 */
function scoresLabel(s: SnapshotSummary): string {
  if (!s.scores.present) return "not measured";
  try {
    const scored = loadScores(s.id);
    return `${scored.curves ?? "uncalibrated"}${scored.stale ? " · stale" : ""}`;
  } catch {
    return "unavailable";
  }
}

/** The curves line: the versions there are, the current one marked; "none (uncalibrated)" without any. */
function curvesLabel(): string {
  try {
    const all = listCurves();
    if (all.length === 0) return "none (uncalibrated)";
    return all.map((c) => (c.current ? `${c.name} (current)` : c.name)).join(", ");
  } catch {
    return "unavailable";
  }
}

function Snapshots({ loaded }: { loaded: Loaded }) {
  if (loaded.kind === "unreadable") {
    return (
      <>
        <p className="job-message">Could not read the runs root. Check that ARIADNE_RUNS names a readable directory.</p>
        <div className="job-actions">
          <a className="btn" href="/">
            Retry
          </a>
        </div>
      </>
    );
  }
  if (loaded.snapshots.length === 0) {
    return (
      <p className="empty">
        No snapshots yet. Run <code>scripts/env.sh npx ariadne crawl --config &lt;file&gt;</code>, then reload.
      </p>
    );
  }
  const n = loaded.snapshots.length;
  return (
    <div className="table-scroll" role="region" aria-labelledby="snapshots-caption" tabIndex={0}>
      <table className="facts">
        <caption id="snapshots-caption" className="sr-only">
          {n === 1 ? "1 snapshot" : `${n} snapshots`}, newest first
        </caption>
        <thead>
          <tr>
            <th scope="col">Snapshot</th>
            <th scope="col">Target · role</th>
            <th scope="col">Viewport</th>
            <th scope="col">Crawl</th>
            <th scope="col" className="num">
              States
            </th>
            <th scope="col">Scores</th>
          </tr>
        </thead>
        <tbody>
          {loaded.snapshots.map((s) => (
            <tr key={s.id} data-snapshot-id={s.id}>
              <td className="mono">{s.id}</td>
              <td>
                {s.target} · {s.role}
              </td>
              <td>
                {s.viewportName} <span className="muted">{s.viewportClass}</span>
              </td>
              <td>{s.status}</td>
              <td className="num">{s.states}</td>
              <td data-scores>{scoresLabel(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Home() {
  const loaded = load();
  const count = loaded.kind === "ok" ? loaded.snapshots.length : null;
  return (
    <>
      <h1>Crawl sets</h1>
      <p className="empty">
        No crawl sets to show yet. Crawl one with <code>scripts/env.sh npx ariadne crawl --config &lt;file&gt;</code>.
      </p>
      <section className="panel" aria-labelledby="snapshots-heading">
        <h2 id="snapshots-heading" className="section-heading">
          Snapshots{count !== null && count > 0 && <span className="count"> {count}</span>}
        </h2>
        <Snapshots loaded={loaded} />
        <p className="muted" data-curves>
          Scoring curves: {curvesLabel()}
        </p>
      </section>
    </>
  );
}
