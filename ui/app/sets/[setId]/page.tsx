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
import { Explain } from "../../components/Explain";
import { Icon } from "../../components/Icon";
import { EXPLAIN } from "@/lib/explain";
import { loadInbox, type InboxItem } from "@/lib/inbox";
import { BackLink } from "../../components/BackLink";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Crawl set · Ariadne" };

function findSet(setId: string): CrawlSetSummary | null {
  return listCrawlSets().find((s): s is CrawlSetSummary => s.readable && s.id === setId) ?? null;
}

/**
 * This set's inbox items (pass 1, option C: the set badges expanded into an attention strip). Measure and
 * Resume crawl are in the title row already, so their items show no second button here.
 */
function strip(setId: string): InboxItem[] {
  const inbox = loadInbox();
  if (inbox.kind !== "ok") return [];
  return inbox.groups.flatMap((g) => g.items).filter((i) => i.setId === setId);
}

function Strip({ items }: { items: InboxItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs attention in this set" className="strip" data-strip>
      <ul className="items">
        {items.map((i) => {
          const link = i.action.kind === "link" && i.kind !== "unfinished" ? i.action : null;
          return (
            <li key={i.key} className="item" data-item={i.kind}>
              <span className="item-badge">
                <span className="badge" data-badge={i.kind}>
                  <Icon name={i.badge.icon} />
                  {i.badge.word}
                </span>
              </span>
              <span className="item-text">
                <span className="item-title">{i.kind === "suggestions" ? "Suggested flows" : i.kind === "not-found" ? i.title.split(" · ")[0] : i.title}</span>
                <span className="why">{i.why}</span>
              </span>
              <span className="item-action">
                {link && (
                  <a className="btn" href={link.href}>
                    {link.label}
                  </a>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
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
      <BackLink href="/sets" label="Sets" />
      <p className="eyebrow set-eyebrow">Crawl set</p>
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
      <Strip items={strip(set.id)} />
      <SetTabs setId={set.id} target={set.target} here="members" />
      <dl className="fact-tiles">
        <div className="fact-tile">
          <dt>
            Mode <Explain e={EXPLAIN.mode} />
          </dt>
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
