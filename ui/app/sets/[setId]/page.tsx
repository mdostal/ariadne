// /sets/[setId]: the crawl set page (G1 brief, view 1b), the hub for everything set-scoped.
// ui-crawl-sets-list builds the title, the set badges, the Members tab, the fact tiles and the members
// table with an "Open" column; ui-measure-action adds "Re-measure set" and its JobProgress, and
// ui-crawl-progress "Resume crawl". Later stories add their set tabs (Features, Flows, Suggestions,
// Priorities) and the Graph link when its route exists; ui-app-overview added the App overview link
// (MembersTable's "Open" column); ui-flows added the Flows tab and ui-features-view the Features tab (components/SetTabs.tsx).
//
// The id is never used to build a path: the set is looked up in listCrawlSets() by exact id, so an
// unknown or malformed id (one with '..' included) is the 404 page.
//
// Pass 2, option C "Verdict first": under the set tabs, one sentence (ui/lib/verdicts.ts setVerdict:
// members crawled, a member stopped at its budget, flows not found, suggestions waiting, measure state)
// with the set's next actions (the links pass 1's attention strip held; the strip itself is gone, it
// repeated the sentence) and its facts (states, scores, the change since the previous crawl of this
// target and role, from listCrawlSets). Mode, created, id and breakpoints are one meta line. The members
// table gains a one-line verdict per member and a Graph link; a Quality line (loadRunQuality per member)
// and a Flows line (the declared flows of the measured members, linking to Flow detail) follow it.
import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { isFlowId, isSetId, isSnapshotId, listCrawlSets, loadRunQuality, type CrawlSetSummary, type CurvesSelection } from "@/lib/read";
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
import { Verdict } from "../../components/Verdict";
import { CopyLink } from "../../components/ExportBar";
import { setVerdict } from "@/lib/verdicts";
import { previousSetStates } from "@/lib/previous-crawl";
import { readScores } from "@/lib/scores-view";
import { flowHref } from "@/lib/flows-view";
import { text } from "@/lib/format";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ setId: string }> }): Promise<Metadata> {
  const { setId } = await params;
  return { title: isSetId(setId) && findSet(setId) ? `Crawl set · ${setId} · Ariadne` : "Not found · Ariadne" };
}

/** One read per request: the title and the page share it (React cache). */
const findSet = cache((setId: string): CrawlSetSummary | null => listCrawlSets().find((s): s is CrawlSetSummary => s.readable && s.id === setId) ?? null);

/**
 * This set's inbox items (pass 1, option C: the set badges expanded into an attention strip). Measure and
 * Resume crawl are in the title row already, so their items show no second button here.
 */
function strip(setId: string): InboxItem[] {
  const inbox = loadInbox();
  if (inbox.kind !== "ok") return [];
  return inbox.groups.flatMap((g) => g.items).filter((i) => i.setId === setId);
}

/** The set's next actions: the links its inbox items carry (Review, Open flows, …), in the inbox's order. */
function Actions({ items }: { items: InboxItem[] }) {
  const links = items.flatMap((i) => (i.action.kind === "link" && i.kind !== "unfinished" ? [{ key: i.key, kind: i.kind, label: i.action.label, href: i.action.href }] : []));
  if (links.length === 0) return null;
  return (
    <ul className="verdict-links" aria-label="Needs attention in this set" data-strip>
      {links.map((l) => (
        <li key={l.key} data-item={l.kind}>
          <a className="btn" href={l.href}>
            {l.label}
            <span className="sr-only"> · {l.kind === "suggestions" ? "suggested flows" : l.kind === "not-found" ? "flows not found" : l.kind}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Quality per member (loadRunQuality, as the States table reads it): checked members and their findings. */
function qualityLine(set: CrawlSetSummary): string {
  let checked = 0;
  let found = 0;
  const crawled = set.viewports.filter((v) => v.snapshotId && isSnapshotId(v.snapshotId) && set.members.some((m) => m.id === v.snapshotId));
  for (const v of crawled) {
    try {
      const q = loadRunQuality(v.snapshotId!);
      if (q.findings.status === "available") {
        checked++;
        found += q.findings.data.findings.length;
      }
    } catch {
      // an unreadable findings file counts as not checked here; the States table says why
    }
  }
  if (crawled.length === 0) return "Quality: no member crawled yet";
  if (checked === 0) return "Quality: not checked on any member (run ariadne check)";
  return `Quality: checked on ${checked} of ${crawled.length} members, ${found} ${found === 1 ? "finding" : "findings"}`;
}

/** The declared flows of the set's measured members, in first-seen order; "not found" when any member missed it. */
function flowsLine(set: CrawlSetSummary): { id: string; name: string; notFound: boolean }[] {
  const out = new Map<string, { id: string; name: string; notFound: boolean }>();
  for (const v of set.viewports) {
    if (!v.snapshotId || !isSnapshotId(v.snapshotId)) continue;
    const sc = readScores(v.snapshotId, "current" as CurvesSelection);
    const flows = sc.kind === "ok" && typeof sc.scored.raw.flows === "object" && sc.scored.raw.flows !== null ? sc.scored.raw.flows : null;
    for (const [id, f] of Object.entries(flows ?? {})) {
      if (typeof f !== "object" || f === null || f.kind === "auto") continue;
      const prev = out.get(id);
      const notFound = f.status !== "resolved";
      if (prev) prev.notFound ||= notFound;
      else out.set(id, { id, name: text(f.name) || id, notFound });
    }
  }
  return [...out.values()];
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
  const items = strip(set.id);
  const count = (kind: string): number => items.filter((i) => i.kind === kind).reduce((n, i) => n + (i.count ?? 1), 0);
  const crawledMembers = set.members.length;
  const measuredMembers = set.members.filter((m) => m.scores.present).length;
  const verdict = setVerdict({
    members: set.viewports.map((v) => {
      const sm = set.members.find((m) => m.id === v.snapshotId);
      return { name: v.name, status: sm?.status ?? v.status, states: sm ? sm.states : null, partial: sm?.coverage.partial ?? 0, unexplored: sm?.coverage.unexplored ?? 0 };
    }),
    notFound: count("not-found"),
    suggestions: count("suggestions"),
    measured: crawledMembers > 0 && measuredMembers === crawledMembers ? "all" : measuredMembers > 0 ? "some" : "none",
    stale: set.scoresSetStale || set.members.some((m) => m.scores.stale !== null),
    previous: previousSetStates(set.id),
    totalStates: set.members.reduce((n, m) => n + m.states, 0),
  });
  const flows = flowsLine(set);
  return (
    <>
      <BackLink href="/sets" label="Sets" />
      <div className="title-row">
        <h1 id="page-title">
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
      <div className="meta-line explain-row" data-set-meta>
        <span>
          Mode: <strong>{set.mode}</strong>
        </span>
        <Explain e={EXPLAIN.mode} />
        <span>
          created <time dateTime={set.createdAt}>{when}</time>
        </span>
        <span className="mono" data-set-id>
          {set.id}
        </span>
        {bp && <span className="mono">Breakpoints {bp}</span>}
      </div>
      <SetTabs setId={set.id} target={set.target} here="members" />
      <Verdict
        v={verdict}
        label="Set verdict"
        extra={<span data-quality-line>{qualityLine(set)}</span>}
        actions={
          <>
            <Actions items={items} />
            <CopyLink />
          </>
        }
      />
      <section className="panel members-panel" aria-labelledby="members-heading">
        <h2 id="members-heading" className="section-heading">
          Members<span className="count"> {set.viewports.length}</span>
        </h2>
        <MembersTable set={set} open="open" />
      </section>
      {flows.length > 0 && (
        <p className="flows-line" data-flows-line>
          <span className="eyebrow">Flows</span>{" "}
          {flows.map((f, i) => (
            <span key={f.id}>
              {i > 0 && " · "}
              {isFlowId(f.id) ? <a href={flowHref(set.id, f.id)}>{f.name}</a> : f.name}
              {f.notFound && <span className="muted"> (not found)</span>}
            </span>
          ))}
        </p>
      )}
    </>
  );
}
