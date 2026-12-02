// /sets/[setId]: the crawl set page (G1 brief, view 1b), the hub for everything set-scoped.
// ui-crawl-sets-list builds the title, the set badges, the Members tab, the fact tiles and the members
// table with an "Open" column; ui-measure-action adds "Re-measure set" and its JobProgress, and
// ui-crawl-progress "Resume crawl". Later stories add their set tabs (Features, Flows, Suggestions,
// Priorities) and the Graph link when its route exists; ui-app-overview added the App overview link
// (MembersTable's "Open" column); ui-flows added the Flows tab and ui-features-view the Features tab (components/SetTabs.tsx).
//
// The id is never used to build a path: the set is looked up in listCrawlSets() by exact id, so an
// unknown or malformed id (one with '..' included) is the 404 page.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { listCrawlSets, type CrawlSetSummary } from "@/lib/read";
import { formatTime } from "@/lib/format";
import { SetBadges, setBadges } from "../../components/Badges";
import { MeasureButton } from "../../components/MeasureButton";
import { MembersTable } from "../../components/MembersTable";
import { activeMeasureJobFor } from "@/lib/measure";
import { canResume } from "@/lib/queue";
import { SetTabs } from "../../components/SetTabs";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Crawl set · Ariadne" };

function findSet(setId: string): CrawlSetSummary | null {
  return listCrawlSets().find((s): s is CrawlSetSummary => s.readable && s.id === setId) ?? null;
}

/** Breakpoints of a set that used `auto`: the widths of its auto-detected members. */
function breakpoints(set: CrawlSetSummary): string | null {
  const auto = set.viewports.filter((v) => v.source === "auto").map((v) => v.width);
  return auto.length > 0 ? `auto: ${auto.join(" · ")}` : null;
}

export default async function CrawlSetPage({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  const set = findSet(setId);
  if (!set) notFound();
  const when = formatTime(set.createdAt);
  const bp = breakpoints(set);
  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <ol>
          <li>
            <a href="/">Crawl sets</a>
          </li>
          <li aria-current="page">
            {set.target} · {set.role} · {when}
          </li>
        </ol>
      </nav>
      <div className="title-row">
        <h1>
          {set.target} · {set.role}
        </h1>
        <SetBadges set={set} />
        <MeasureButton id={set.id} kind="set" measured={!setBadges(set).notMeasured} initialJob={activeMeasureJobFor(set.id)} />
        {canResume(set) && (
          <a className="btn" href={`/progress?set=${encodeURIComponent(set.id)}#enqueue`} data-resume-crawl>
            Resume crawl
          </a>
        )}
      </div>
      <SetTabs setId={set.id} target={set.target} here="members" />
      <dl className="fact-tiles">
        <div className="fact-tile">
          <dt>Mode</dt>
          <dd>{set.mode}</dd>
        </div>
        <div className="fact-tile">
          <dt>Created</dt>
          <dd>
            <time dateTime={set.createdAt}>{when}</time>
          </dd>
        </div>
        <div className="fact-tile">
          <dt>Crawl set</dt>
          <dd className="mono">{set.id}</dd>
        </div>
        {bp && (
          <div className="fact-tile">
            <dt>Breakpoints</dt>
            <dd className="mono">{bp}</dd>
          </div>
        )}
      </dl>
      <section className="panel" aria-labelledby="members-heading">
        <h2 id="members-heading" className="section-heading">
          Members<span className="count"> {set.viewports.length}</span>
        </h2>
        <MembersTable set={set} open="open" />
      </section>
    </>
  );
}
