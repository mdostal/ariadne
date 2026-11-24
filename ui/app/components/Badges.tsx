// Badges (G1 brief, rule (j)): the crawl set badges (Running, Unfinished crawl, Stale scores, Not
// measured), a member's scores status ("Measured", "Stale: <reason>", "Not measured"), its crawl status
// (plain words, "pending" included) and the coverage marks. Every badge is an aria-hidden icon next to a
// word: colour is never the only carrier of meaning.
//
// ui-crawl-sets-list owns this display. The facts come from the read library (CrawlSetSummary,
// SnapshotSummary.scores.stale, src/read/sets.ts); nothing here computes staleness, coverage or
// whether a job runs. Later views (States table, measure action, graph) reuse these components and
// never restyle or re-derive them.
import type { CoverageCounts, CrawlSetSummary, SnapshotSummary, StaleReason } from "@/lib/read";
import { Icon, type IconName } from "./Icon";

type Tone = "running" | "unfinished" | "stale" | "not-measured";

export function Badge({ tone, icon, children }: { tone: Tone; icon: IconName; children: React.ReactNode }) {
  return (
    <span className={`badge badge-${tone}`} data-badge={tone}>
      <Icon name={icon} />
      {children}
    </span>
  );
}

/** The designed words for each StaleReason (rule (g)). The first three need a re-measure. */
export const STALE_TEXT: Record<StaleReason, string> = {
  "graph-changed": "graph changed",
  "measure-config-changed": "measure config changed",
  "measure-version-changed": "measure version changed",
  "leaves-added": "new leaves available",
};

export function RunningBadge() {
  return (
    <Badge tone="running" icon="play">
      Running
    </Badge>
  );
}

export function UnfinishedBadge() {
  return (
    <Badge tone="unfinished" icon="circle-dashed">
      Unfinished crawl
    </Badge>
  );
}

/**
 * "Stale scores" on a set; "Stale: <reason>" on a member when `reason` is given. With `remeasure`
 * (the States table, view 5a), a reason that needs a re-measure reads "Re-measure needed: <reason>";
 * 'leaves-added' keeps "Stale: new leaves available", because its values are still valid.
 */
export function StaleBadge({ reason, remeasure = false }: { reason?: StaleReason; remeasure?: boolean }) {
  const words = reason ? STALE_TEXT[reason] ?? reason : null;
  return (
    <Badge tone="stale" icon="refresh-cw">
      {words === null ? "Stale scores" : remeasure && reason !== "leaves-added" ? `Re-measure needed: ${words}` : `Stale: ${words}`}
    </Badge>
  );
}

export function NotMeasuredBadge() {
  return (
    <Badge tone="not-measured" icon="circle">
      Not measured
    </Badge>
  );
}

/**
 * Which set badges apply, from the read library's facts:
 * - Running: an active job targets the set (CrawlSetSummary.running). It replaces Unfinished crawl.
 * - Unfinished crawl: set.json says 'unfinished', or 'running' with no active job (a dead runner).
 * - Stale scores: a member's scores are stale, or scores-set.json no longer matches the members.
 * - Not measured: members were crawled and none of them has scores.json.
 */
export function setBadges(set: CrawlSetSummary): { running: boolean; unfinished: boolean; stale: boolean; notMeasured: boolean } {
  const unfinished = !set.running && (set.status === "unfinished" || set.status === "running");
  const stale = set.scoresSetStale || set.members.some((m) => m.scores.stale !== null);
  const notMeasured = set.members.length > 0 && set.members.every((m) => !m.scores.present);
  return { running: set.running, unfinished, stale, notMeasured };
}

export function SetBadges({ set }: { set: CrawlSetSummary }) {
  const b = setBadges(set);
  if (!b.running && !b.unfinished && !b.stale && !b.notMeasured) return null;
  return (
    <span className="badges" data-set-badges>
      {b.running && <RunningBadge />}
      {b.unfinished && <UnfinishedBadge />}
      {b.stale && <StaleBadge />}
      {b.notMeasured && <NotMeasuredBadge />}
    </span>
  );
}

/** A crawled member's scores status: "Measured", "Stale: <reason>" or "Not measured". */
export function MemberScores({ summary }: { summary: SnapshotSummary }) {
  if (!summary.scores.present) return <NotMeasuredBadge />;
  if (summary.scores.stale !== null) return <StaleBadge reason={summary.scores.stale} />;
  return <span>Measured</span>;
}

/** A member's crawl status in plain words (rule (j)): pending, running, complete, interrupted, budget-exhausted. */
export function CrawlStatus({ status }: { status: string }) {
  return <span data-crawl-status={status}>{status}</span>;
}

const COVERAGE_ICON: Record<keyof CoverageCounts, IconName> = {
  complete: "circle-filled",
  partial: "circle-half",
  unexplored: "circle",
};

/** The three coverage counts, each an icon plus a number, with the word as its text equivalent ("212 complete"). */
export function CoverageCountsView({ coverage }: { coverage: CoverageCounts }) {
  return (
    <span className="coverage-counts">
      {(["complete", "partial", "unexplored"] as const).map((k) => (
        <span key={k} className="coverage-count" data-coverage={k}>
          <Icon name={COVERAGE_ICON[k]} size={12} />
          {coverage[k]}
          <span className="sr-only"> {k}</span>
        </span>
      ))}
    </span>
  );
}

/** One state's coverage: icon plus word. */
export function CoverageLabel({ coverage }: { coverage: keyof CoverageCounts }) {
  return (
    <span className="coverage-label" data-coverage={coverage}>
      <Icon name={COVERAGE_ICON[coverage]} size={12} />
      {coverage}
    </span>
  );
}

/** The visible key under a table of coverage counts. */
export function CoverageKey() {
  return (
    <p className="muted coverage-key" aria-hidden="true">
      Coverage key: <CoverageLabel coverage="complete" /> · <CoverageLabel coverage="partial" /> ·{" "}
      <CoverageLabel coverage="unexplored" />
    </p>
  );
}

/**
 * A flow's status (rule (j), ui-flows): "resolved" (check) or "not found" (x), icon plus word. The
 * tones reuse the badge tokens (flows.css): green for resolved, red for not found, never colour alone.
 */
export function FlowStatusBadge({ status }: { status: "resolved" | "not-found" }) {
  const resolved = status === "resolved";
  return (
    <span className={`badge ${resolved ? "badge-resolved" : "badge-not-found"}`} data-badge={resolved ? "resolved" : "not-found"} data-flow-status={status}>
      <Icon name={resolved ? "check" : "x"} />
      {resolved ? "resolved" : "not found"}
    </span>
  );
}

/** A flow's kind tag (rule (j)): config, joined, accepted suggestion, auto. */
export function FlowKindTag({ kind }: { kind: string }) {
  return (
    <span className="tag" data-kind-tag={kind}>
      {kind}
    </span>
  );
}

// ---------- walkthroughs (ui-features-view) ----------

/** A walkthrough's status (C7 Walkthrough.status). Declared here so client modules never import the read library. */
export type WalkthroughStatus = "reached" | "not-found" | "pending";

const WALKTHROUGH: Record<WalkthroughStatus, { icon: IconName; word: string; tone: string }> = {
  reached: { icon: "check", word: "Reached", tone: "badge-done" },
  "not-found": { icon: "x", word: "Not found", tone: "badge-failed" },
  pending: { icon: "ellipsis", word: "Pending", tone: "badge-queued" },
};

/** Rule (j) walkthrough badge: Reached (check), Not found (x) or Pending (ellipsis), always icon plus word. */
export function WalkthroughBadge({ status }: { status: WalkthroughStatus }) {
  const b = WALKTHROUGH[status];
  return (
    <span className={`badge ${b.tone}`} data-walkthrough-badge={status}>
      <Icon name={b.icon} />
      {b.word}
    </span>
  );
}

// ---------- suggestions (ui-suggestions-panel) ----------

/** A suggestion's status (C11 loadSuggestions). Declared here so client modules never import the read library. */
export type SuggestionStatusName = "new" | "accepted" | "rejected";

const SUGGESTION: Record<SuggestionStatusName, { icon: IconName; word: string; tone: string }> = {
  new: { icon: "circle", word: "New", tone: "badge-queued" },
  accepted: { icon: "check", word: "Accepted", tone: "badge-done" },
  rejected: { icon: "x", word: "Rejected", tone: "badge-failed" },
};

/** Rule (j) suggestion badge: New (circle), Accepted (check) or Rejected (x), always icon plus word; no palette. */
export function SuggestionBadge({ status }: { status: SuggestionStatusName }) {
  const b = SUGGESTION[status];
  return (
    <span className={`badge ${b.tone}`} data-suggestion-badge={status}>
      <Icon name={b.icon} />
      {b.word}
    </span>
  );
}
