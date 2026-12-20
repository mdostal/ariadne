// /sets/[setId]/suggestions: the Suggestions panel (G1 brief, item 11, wireframe frame v11;
// ui-suggestions-panel).
//
// Lists crawl set <setId>'s flow suggestions from loadSuggestions (C11): every suggestion once (deduped by
// id across the set's members by the read library, with the viewports that found it), in the read
// library's order (score descending, then firstSeenAt, then id). Three sections, rendered by SuggestionList: New (grouped
// under a feature heading that links to the Features view, the first 25 then "Show all (n)"), Accepted
// (name, flow id linked to Flow detail, priority) and a collapsed Rejected list. No palette on this view:
// the score is a number and every status is an icon plus a word.
//
// Ids never come from the request: the set is found in listCrawlSets() by exact id (an unknown or malformed
// id is the 404 page). Feature names come from the members' features.json (loadFeatures); the accepted
// flow id, priority and rejection time from the target overlay (loadOverlay), read through ui/lib/read.ts.
// Nothing here ranks, scores or writes: Accept and Reject are fetch() calls to /api/flows, which spawns
// `ariadne flows accept|reject`.
import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import {
  isFlowId, isSetId, isSnapshotId, isStateId, listCrawlSets, loadFeatures, loadOverlay, loadSuggestions,
  type CrawlSetSummary, type Overlay, type SetSuggestion,
} from "@/lib/read";
import { formatTime, text } from "@/lib/format";
import { matcherWords, suggestedFlowId, type AcceptedRow, type FeatureHeading, type RejectedRow, type SuggestionCard } from "@/lib/suggestions";
import { stateHref } from "@/lib/switcher";
import { SetTabs } from "../../../components/SetTabs";
import { SuggestionList } from "../../../components/SuggestionList";
import "./suggestions.css";
import { BackLink } from "@/app/components/BackLink";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ setId: string }> }): Promise<Metadata> {
  const { setId } = await params;
  return { title: isSetId(setId) && findSet(setId) ? `Suggestions · ${setId} · Ariadne` : "Not found · Ariadne" };
}

/** One read per request: the title and the page share it (React cache). */
const findSet = cache((setId: string): CrawlSetSummary | null => listCrawlSets().find((s): s is CrawlSetSummary => s.readable && s.id === setId) ?? null);

/** The set's suggestions and its target overlay, or "unreadable" (an overlay or file that cannot be read). */
function readPanel(set: CrawlSetSummary): { rows: SetSuggestion[]; overlay: Overlay | null } | "unreadable" {
  try {
    const rows = loadSuggestions(set.id);
    const overlay = loadOverlay(set.target);
    return { rows, overlay };
  } catch {
    return "unreadable";
  }
}

/** Feature id -> name, from each crawled member's features.json (the first member that names it wins). */
function featureNames(set: CrawlSetSummary): Map<string, string> {
  const names = new Map<string, string>();
  for (const v of set.viewports) {
    if (v.snapshotId === null) continue;
    try {
      for (const f of loadFeatures(v.snapshotId)?.features ?? []) {
        if (f && typeof f.id === "string" && typeof f.name === "string" && !names.has(f.id)) names.set(f.id, f.name);
      }
    } catch {
      // A member without a readable feature inventory: its features are labelled by id.
    }
  }
  return names;
}

function card(s: SetSuggestion): SuggestionCard {
  const snapshotOk = isSnapshotId(s.snapshotId);
  return {
    id: s.id,
    name: text(s.name),
    score: typeof s.score === "number" ? s.score : 0,
    viewports: s.viewports.map(text),
    from: matcherWords(s.from),
    to: matcherWords(s.to),
    evidence: s.evidence.slice(0, 5).map((e) => ({
      rule: text(e.rule),
      detail: text(e.detail),
      stateId: text(e.stateId),
      href: snapshotOk && isStateId(e.stateId) ? stateHref(s.snapshotId, e.stateId) : null,
    })),
    featureId: typeof s.featureId === "string" ? s.featureId : null,
  };
}

export default async function SuggestionsPage({ params }: { params: Promise<{ setId: string }> }) {
  const { setId } = await params;
  if (!isSetId(setId)) notFound();
  const set = findSet(setId);
  if (!set) notFound();

  const setBase = `/sets/${encodeURIComponent(set.id)}`;
  const panel = readPanel(set);

  let body: React.ReactNode;
  let counts: { new: number; accepted: number; rejected: number } | null = null;
  if (panel === "unreadable") {
    body = (
      <div className="notice sugg-section" role="note" data-unreadable="suggestions">
        <p>
          <strong>Could not read suggestions.</strong> A suggestions file or the target&apos;s overlay is damaged or could not be opened.
          Nothing was changed.
        </p>
        <a className="btn" href={`${setBase}/suggestions`} data-retry="suggestions">
          Retry
        </a>
      </div>
    );
  } else if (panel.rows.length === 0) {
    counts = { new: 0, accepted: 0, rejected: 0 };
    body = (
      <p className="empty panel sugg-section" data-empty="suggestions">
        No suggestions yet. The crawler writes them as it explores. Crawl or resume this set to collect them.
      </p>
    );
  } else {
    const { rows, overlay } = panel;
    const names = featureNames(set);
    const fresh = rows.filter((s) => s.status === "new").map(card);
    const features: Record<string, FeatureHeading> = {};
    for (const c of fresh) {
      if (c.featureId === null || Object.hasOwn(features, c.featureId)) continue;
      const member = c.viewports[0];
      features[c.featureId] = {
        label: names.get(c.featureId) ?? c.featureId,
        href: member ? `${setBase}/features?member=${encodeURIComponent(member)}` : `${setBase}/features`,
      };
    }
    const status = overlay?.suggestionStatus ?? {};
    const accepted: AcceptedRow[] = rows
      .filter((s) => s.status === "accepted")
      .map((s) => {
        const flow = overlay?.acceptedFlows.find((f) => f.fromSuggestion === s.id);
        const flowId = flow && isFlowId(flow.id) ? flow.id : suggestedFlowId(s.id);
        const st = Object.hasOwn(status, s.id) ? status[s.id] : null;
        return {
          id: s.id,
          name: text(s.name),
          flowId,
          flowHref: isFlowId(flowId) ? `${setBase}/flows/${encodeURIComponent(flowId)}` : null,
          priority: typeof st?.priority === "number" ? st.priority : null,
        };
      });
    const rejected: RejectedRow[] = rows
      .filter((s) => s.status === "rejected")
      .map((s) => {
        const first = s.evidence[0];
        const more = s.evidence.length - 1;
        return {
          id: s.id,
          name: text(s.name),
          evidence: first ? `${text(first.rule)} · ${text(first.detail)}${more > 0 ? ` (+${more} more)` : ""}` : "",
          at: Object.hasOwn(status, s.id) ? formatTime(status[s.id].at) : "",
        };
      });
    counts = { new: fresh.length, accepted: accepted.length, rejected: rejected.length };
    body = <SuggestionList setId={set.id} cards={fresh} features={features} accepted={accepted} rejected={rejected} />;
  }

  return (
    <>
      <BackLink href={setBase} label={`${set.target} · ${set.role}`} />
      <div className="title-row">
        <h1 id="page-title">Suggested flows</h1>
        {counts && (
          <span className="muted sugg-counts" data-counts>
            {counts.new} new · {counts.accepted} accepted · {counts.rejected} rejected
          </span>
        )}
      </div>
      <SetTabs setId={set.id} target={set.target} here="suggestions" />
      <p className="muted sugg-intro">
        Accept turns a suggestion into a flow of this target (<code>ariadne flows accept</code>); Reject hides it. Both are saved to
        the target&apos;s uncommitted overlay. Exporting accepted flows to the measure config is a CLI step: <code>ariadne flows export</code>.
      </p>
      {body}
    </>
  );
}
