// The members table of a crawl set (G1 brief, views 1a and 1b): one row per set.json viewport with
// viewport name, class and size; crawl status; states; coverage counts; chunks completed; scores
// status; and links to the member's States table and App overview (ui-app-overview). A pending member
// shows "pending" and dashes. Every value is a React text node. No scores, sorting or Measure button
// here (3a owns those).
import type { CrawlSetSummary, CrawlSetViewport, SnapshotSummary } from "@/lib/read";
import { formatTime } from "@/lib/format";
import { CoverageCountsView, CoverageKey, CrawlStatus, MemberScores } from "./Badges";
import { memberLine } from "@/lib/verdicts";

const DASH = "—";

export function statesHref(snapshotId: string): string {
  return `/snapshots/${encodeURIComponent(snapshotId)}/states`;
}

export function overviewHref(snapshotId: string): string {
  return `/snapshots/${encodeURIComponent(snapshotId)}/overview`;
}

/** A crawled member's links: its States table and its App overview (G1 brief, view 1b "Open"), and on the set page its Graph (pass 2). */
export function MemberLinks({ snapshotId, label, graph = false }: { snapshotId: string; label: string; graph?: boolean }) {
  return (
    <span className="member-links">
      <a href={statesHref(snapshotId)}>
        States<span className="sr-only"> of {label}</span>
      </a>
      <span aria-hidden="true"> · </span>
      <a href={overviewHref(snapshotId)}>
        App overview<span className="sr-only"> of {label}</span>
      </a>
      {graph && (
        <>
          <span aria-hidden="true"> · </span>
          <a href={`/graph/${encodeURIComponent(snapshotId)}`} data-member-graph>
            Graph<span className="sr-only"> of {label}</span>
          </a>
        </>
      )}
    </span>
  );
}

function size(v: CrawlSetViewport): string {
  return `${v.width}×${v.height}${v.hasTouch ? " touch" : ""}`;
}

function Row({ v, summary, open }: { v: CrawlSetViewport; summary: SnapshotSummary | undefined; open: "states" | "open" }) {
  const unreadable = v.snapshotId !== null && summary === undefined;
  return (
    <tr data-viewport={v.name} data-snapshot-id={v.snapshotId ?? undefined}>
      <th scope="row" className="viewport-cell">
        {v.name} <span className="muted">{v.class} · {size(v)}</span>
      </th>
      <td data-col="crawl" data-label="Crawl">
        <CrawlStatus status={summary?.status ?? v.status} />
      </td>
      <td className="num" data-col="states" data-label="States">
        {summary ? summary.states : DASH}
      </td>
      <td data-col="coverage" data-label="Coverage">{summary ? <CoverageCountsView coverage={summary.coverage} /> : DASH}</td>
      <td className="num" data-col="chunks" data-label="Chunks">
        {summary ? summary.chunksCompleted : DASH}
      </td>
      <td data-col="scores" data-label="Scores">
        {summary ? <MemberScores summary={summary} /> : unreadable ? "Could not read this snapshot" : DASH}
      </td>
      {open === "open" && (
        <td data-col="summary" data-member-line data-label="In short">
          {memberLine({
            name: v.name,
            status: summary?.status ?? v.status,
            states: summary ? summary.states : null,
            partial: summary?.coverage.partial ?? 0,
            unexplored: summary?.coverage.unexplored ?? 0,
          })}
        </td>
      )}
      <td data-col="links">
        {summary && <MemberLinks snapshotId={summary.id} label={v.name} graph={open === "open"} />}
        {open === "open" && !summary && DASH}
      </td>
    </tr>
  );
}

export function MembersTable({ set, open = "states" }: { set: CrawlSetSummary; open?: "states" | "open" }) {
  const captionId = `members-${set.id}`;
  return (
    <>
      <div className="table-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
        <table className="facts members">
          <caption id={captionId} className="sr-only">
            Members of crawl set {set.target} · {set.role}, created {formatTime(set.createdAt)}
          </caption>
          <thead>
            <tr>
              <th scope="col">Viewport</th>
              <th scope="col">Crawl</th>
              <th scope="col" className="num">
                States
              </th>
              <th scope="col">Coverage</th>
              <th scope="col" className="num">
                Chunks
              </th>
              <th scope="col">Scores</th>
              {open === "open" && <th scope="col">In short</th>}
              <th scope="col">{open === "open" ? "Open" : <span className="sr-only">Links</span>}</th>
            </tr>
          </thead>
          <tbody>
            {set.viewports.map((v) => (
              <Row key={v.name} v={v} summary={set.members.find((m) => m.id === v.snapshotId)} open={open} />
            ))}
          </tbody>
        </table>
      </div>
      <CoverageKey />
    </>
  );
}
