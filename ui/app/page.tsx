// The home view (`/`). The "Crawl sets" heading stays a placeholder until ui-crawl-sets-list
// replaces this page with the crawl sets list (G1 brief, view 1a). Until then a plain Snapshots
// section lists every snapshot under the runs root, read through the server-only facade
// (listSnapshots(), C11): id, target and role, viewport, crawl status and state count. No scores
// and no colour (ui-read-lib-bridge). Every crawled value is rendered as a React text node.
import { listSnapshots, type SnapshotSummary } from "@/lib/read";

type Loaded = { kind: "ok"; snapshots: SnapshotSummary[] } | { kind: "unreadable" };

function load(): Loaded {
  try {
    return { kind: "ok", snapshots: listSnapshots() };
  } catch {
    // The runs root itself could not be read (listSnapshots skips bad snapshot directories).
    return { kind: "unreadable" };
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
      </section>
    </>
  );
}
