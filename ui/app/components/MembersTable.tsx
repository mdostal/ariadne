// The members table of a crawl set (G1 brief, views 1a and 1b): one row per set.json viewport with
// viewport name, class and size; crawl status; states; coverage counts; chunks completed; scores
// status; and a link to the member's states index. A pending member shows "pending" and dashes. Every
// value is a React text node. No scores, sorting or Measure button here (3a owns those).
import type { CrawlSetSummary, CrawlSetViewport, SnapshotSummary } from "@/lib/read";
import { formatTime } from "@/lib/format";
import { CoverageCountsView, CoverageKey, CrawlStatus, MemberScores } from "./Badges";

const DASH = "—";

export function statesHref(snapshotId: string): string {
  return `/snapshots/${encodeURIComponent(snapshotId)}/states`;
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
      <td data-col="crawl">
        <CrawlStatus status={summary?.status ?? v.status} />
      </td>
      <td className="num" data-col="states">
        {summary ? summary.states : DASH}
      </td>
      <td data-col="coverage">{summary ? <CoverageCountsView coverage={summary.coverage} /> : DASH}</td>
      <td className="num" data-col="chunks">
        {summary ? summary.chunksCompleted : DASH}
      </td>
      <td data-col="scores">
        {summary ? <MemberScores summary={summary} /> : unreadable ? "Could not read this snapshot" : DASH}
      </td>
      <td data-col="links">
        {summary && (
          <a href={statesHref(summary.id)}>
            States<span className="sr-only"> of {v.name}</span>
          </a>
        )}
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
