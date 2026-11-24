// The home view (`/`): the crawl sets list (G1 brief, view 1a; ui-crawl-sets-list). One panel per
// crawl set, newest first: target, role, mode tag, created time, the set badges, "Open set" and the
// target's "Priorities" link (ui-priorities-editor, slug targets only), then the members table. Snapshots that belong to no listed set (a single crawl, or a copy) are listed
// under "Other snapshots". Reads go through the server-only facade (listCrawlSets, listSnapshots,
// C11); the badges' facts come from the read library and Badges.tsx only displays them. No scores,
// sorting, filters or Measure button here. Every value is a React text node.
import type { Metadata } from "next";
import { isTargetSlug, listRuns, type CrawlSetListing, type SnapshotSummary } from "@/lib/read";
import { formatTime, plural } from "@/lib/format";
import { CoverageCountsView, CrawlStatus, MemberScores, SetBadges } from "./components/Badges";
import { MemberLinks, MembersTable } from "./components/MembersTable";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Crawl sets · Ariadne" };

type Loaded = { kind: "ok"; sets: CrawlSetListing[]; others: SnapshotSummary[] } | { kind: "unreadable" };

function load(): Loaded {
  try {
    // One pass: each member graph is read once for both the sets and "Other snapshots".
    const { sets, others } = listRuns();
    return { kind: "ok", sets, others };
  } catch {
    // The runs root itself could not be read (both listings skip bad entries).
    return { kind: "unreadable" };
  }
}

function SetPanel({ set, index }: { set: CrawlSetListing; index: number }) {
  const headingId = `set-${index}-heading`;
  if (!set.readable) {
    return (
      <section className="panel set-panel" aria-labelledby={headingId} data-set-id={set.id}>
        <div className="set-head">
          <h2 id={headingId} className="set-title">
            <span className="mono">{set.id}</span>
          </h2>
        </div>
        <p className="job-message">Could not read this set. Its set.json is missing or is not a crawl set manifest.</p>
      </section>
    );
  }
  const when = formatTime(set.createdAt);
  return (
    <section className="panel set-panel" aria-labelledby={headingId} data-set-id={set.id}>
      <div className="set-head">
        <h2 id={headingId} className="set-title">
          {set.target} <span className="set-role">· {set.role}</span>{" "}
          <time className="set-time" dateTime={set.createdAt}>
            {when}
          </time>
        </h2>
        <span className="tag" data-mode={set.mode}>
          mode {set.mode}
        </span>
        <SetBadges set={set} />
        <a className="open-set" href={`/sets/${encodeURIComponent(set.id)}`}>
          Open set<span className="sr-only"> {set.target} · {set.role}, {when}</span>
        </a>
        {isTargetSlug(set.target) && (
          <a className="set-link" href={`/targets/${encodeURIComponent(set.target)}/priorities`} data-priorities-link>
            Priorities<span className="sr-only"> of {set.target}</span>
          </a>
        )}
      </div>
      <MembersTable set={set} />
    </section>
  );
}

function OtherSnapshots({ others }: { others: SnapshotSummary[] }) {
  return (
    <section className="panel" aria-labelledby="other-heading">
      <h2 id="other-heading" className="section-heading">
        Other snapshots<span className="count"> {others.length}</span>
      </h2>
      <div className="table-scroll" role="region" aria-labelledby="other-caption" tabIndex={0}>
        <table className="facts">
          <caption id="other-caption" className="sr-only">
            {plural(others.length, "snapshot")} outside any crawl set, newest first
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
              <th scope="col">Coverage</th>
              <th scope="col">Scores</th>
              <th scope="col">
                <span className="sr-only">Links</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {others.map((s) => (
              <tr key={s.id} data-snapshot-id={s.id}>
                <td className="mono">{s.id}</td>
                <td>
                  {s.target} · {s.role}
                </td>
                <td>
                  {s.viewportName} <span className="muted">{s.viewportClass}</span>
                </td>
                <td>
                  <CrawlStatus status={s.status} />
                </td>
                <td className="num">{s.states}</td>
                <td>
                  <CoverageCountsView coverage={s.coverage} />
                </td>
                <td data-col="scores">
                  <MemberScores summary={s} />
                </td>
                <td>
                  <MemberLinks snapshotId={s.id} label={s.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function Home() {
  const loaded = load();
  if (loaded.kind === "unreadable") {
    return (
      <>
        <h1>Crawl sets</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Could not read the runs root. Check that ARIADNE_RUNS names a readable directory.</p>
          <div className="job-actions">
            <a className="btn" href="/">
              Retry
            </a>
          </div>
        </section>
      </>
    );
  }
  const { sets, others } = loaded;
  return (
    <>
      <div className="title-row">
        <h1>Crawl sets</h1>
        <span className="muted" data-set-count={sets.length}>
          {plural(sets.length, "set")} · newest first
        </span>
      </div>
      {sets.length === 0 && (
        <p className="empty">
          No crawl sets yet. Run <code>ariadne crawl --config configs/&lt;target&gt;.json --viewports desktop,tablet,mobile</code>,
          then reload.
        </p>
      )}
      {sets.map((set, i) => (
        <SetPanel key={set.id} set={set} index={i} />
      ))}
      {others.length > 0 && <OtherSnapshots others={others} />}
    </>
  );
}
