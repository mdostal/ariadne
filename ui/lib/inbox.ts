import "server-only";
// The "Needs attention" inbox (pass 1, option C): home answers "what needs me?". It is an aggregation of
// facts the UI already reads, through @/lib/read only: the jobs and their heartbeats (listJobs, loadQueue),
// the set badges (listRuns: running, unfinished, stale scores, not measured, unmeasured members), the
// new flow suggestions (loadSuggestions) and the walkthroughs a crawl could not reach (loadWalkthroughs).
// It writes nothing and adds no backend state: every item ends in an action the product already has
// (a link, or the existing MeasureButton with its own POST /api/measure).
//
// Groups are in severity order, worst first: Jobs, Crawls to finish, Scores to refresh, Not measured,
// To review. Within a group, items are newest first.
import { cache } from "react";
import { setBadges, STALE_TEXT } from "@/app/components/Badges";
import type { IconName } from "@/app/components/Icon";
import { EXPLAIN, type Explainer } from "./explain";
import { formatTime, plural } from "./format";
import { notResponding } from "./job-health";
import { ERROR_TEXT, KIND_LABEL } from "./job-messages";
import { toPublicJob, type PublicJob } from "./public-job";
import { canResume } from "./queue";
import {
  isSnapshotId, isTargetSlug, listRuns, loadRunQuality, readApi, type CrawlSetListing, type CrawlSetSummary, type JobStatus, type QueueJob, type SnapshotSummary,
} from "./read";

export type GroupId = "jobs" | "crawls" | "scores" | "measure" | "review";

export const GROUPS: readonly { id: GroupId; heading: string; explain: Explainer }[] = [
  { id: "jobs", heading: "Jobs", explain: EXPLAIN.jobs },
  { id: "crawls", heading: "Crawls to finish", explain: EXPLAIN.crawls },
  { id: "scores", heading: "Scores to refresh", explain: EXPLAIN.scores },
  { id: "measure", heading: "Not measured", explain: EXPLAIN.measure },
  { id: "review", heading: "To review", explain: EXPLAIN.review },
];

/** What an item ends in: a link to an existing page, or the existing Measure button of a set. */
export type ItemAction =
  | { kind: "link"; label: string; href: string; icon?: IconName }
  | { kind: "measure"; setId: string; measured: boolean }
  | { kind: "none" };

export interface InboxItem {
  key: string;
  group: GroupId;
  /** The item's kind, for tests and styling: not-responding, failed, running, unfinished, unreadable, stale, not-measured, partly-measured, suggestions, not-found. */
  kind: string;
  badge: { icon: IconName; word: string };
  title: string;
  /** The page the title opens (the set, or the job); null when there is none. */
  href: string | null;
  /** ISO time the item is sorted and dated by. */
  at: string | null;
  why: string;
  action: ItemAction;
  /** The crawl set the item is about, if any. */
  setId: string | null;
  /** How many things the item counts (new suggestions, flows not found), for the set page's verdict. */
  count?: number;
  /** A job item's job, for its row's Cancel (pass 3 graft 5: Open job and Cancel on the "Needs you" rows). */
  job?: PublicJob;
  /** A not-found item's flows, each with the members that missed it, for an "Open flow" link per flow (pass 3). */
  flows?: { id: string; where: string[] }[];
}

export interface InboxGroup {
  id: GroupId;
  heading: string;
  explain: Explainer;
  items: InboxItem[];
}

export interface RunningCard {
  title: string;
  states: number | null;
  frontier: number | null;
  cycle: number;
  done: number | null;
  total: number | null;
}

export interface LatestSet {
  id: string;
  target: string;
  role: string;
  createdAt: string;
  badges: ReturnType<typeof setBadges>;
}

export type Inbox =
  | {
      kind: "ok";
      groups: InboxGroup[];
      total: number;
      sets: number;
      verdict: string;
      running: RunningCard | null;
      /** Active (queued or running) jobs, as listJobs({ active: true }) counts them. */
      runningCount: number;
      /** Running jobs that sent no heartbeat past the crash rule (the "Needs you" jobs). */
      stalledCount: number;
      queuedCount: number;
      latest: LatestSet[];
      setCount: number;
      listing: CrawlSetListing[];
      others: SnapshotSummary[];
    }
  | { kind: "unreadable" };

const setHref = (id: string): string => `/sets/${encodeURIComponent(id)}`;
const setName = (s: Pick<CrawlSetSummary, "target" | "role">): string => `${s.target} · ${s.role}`;
const size = (v: { width: number; height: number }): string => `${v.width}×${v.height}`;

/** Each member's crawl in plain words: "desktop interrupted at 4 states · mobile pending". */
function memberWords(set: CrawlSetSummary): string {
  return set.viewports
    .map((v) => {
      const m = set.members.find((s) => s.id === v.snapshotId);
      if (!m) return `${v.name} ${v.status}`;
      return m.status === "complete" ? `${v.name} complete` : `${v.name} ${m.status} at ${plural(m.states, "state")}`;
    })
    .join(" · ");
}

function crawlItems(set: CrawlSetSummary, b: ReturnType<typeof setBadges>): InboxItem[] {
  const base = { group: "crawls" as const, title: setName(set), href: setHref(set.id), at: set.createdAt, setId: set.id };
  if (b.running) {
    return [{ ...base, key: `running:${set.id}`, kind: "running", badge: { icon: "play", word: "Running" }, why: `${memberWords(set)} · mode ${set.mode}`, action: { kind: "link", label: "Watch progress", href: "/progress" } }];
  }
  if (b.unfinished) {
    const action: ItemAction = canResume(set)
      ? { kind: "link", label: "Resume crawl", href: `/progress?set=${encodeURIComponent(set.id)}#enqueue`, icon: "play" }
      : { kind: "link", label: "Open set", href: setHref(set.id) };
    return [{ ...base, key: `unfinished:${set.id}`, kind: "unfinished", badge: { icon: "circle-dashed", word: "Unfinished crawl" }, why: `${memberWords(set)} · mode ${set.mode}`, action }];
  }
  return [];
}

function scoreItems(set: CrawlSetSummary, b: ReturnType<typeof setBadges>): InboxItem[] {
  const base = { title: setName(set), href: setHref(set.id), at: set.createdAt, setId: set.id };
  const out: InboxItem[] = [];
  if (b.stale) {
    const stale = set.viewports.flatMap((v) => {
      const m = set.members.find((s) => s.id === v.snapshotId);
      return m?.scores.stale ? [{ v, reason: m.scores.stale }] : [];
    });
    const reasons = [...new Set(stale.map((s) => s.reason))];
    const word = reasons.length === 1 ? `Stale: ${STALE_TEXT[reasons[0]] ?? reasons[0]}` : "Stale scores";
    const current = set.members.filter((m) => m.scores.present && m.scores.stale === null).length;
    const why =
      stale.length === 0
        ? "The set's scores-set.json no longer matches its members"
        : `${stale.map((s) => `${s.v.name} ${size(s.v)}`).join(", ")}${current > 0 ? ` · ${current === 1 ? "1 other member is" : `the other ${current} members are`} current` : ""}`;
    out.push({ ...base, key: `stale:${set.id}`, group: "scores", kind: "stale", badge: { icon: "refresh-cw", word }, why, action: { kind: "measure", setId: set.id, measured: true } });
  }
  const crawled = set.members;
  const unmeasured = set.viewports.filter((v) => crawled.some((m) => m.id === v.snapshotId && !m.scores.present));
  if (b.notMeasured) {
    out.push({ ...base, key: `not-measured:${set.id}`, group: "measure", kind: "not-measured", badge: { icon: "circle", word: "Not measured" }, why: `${plural(crawled.length, "member")} crawled, none measured`, action: { kind: "measure", setId: set.id, measured: false } });
  } else if (unmeasured.length > 0) {
    out.push({
      ...base,
      key: `partly-measured:${set.id}`,
      group: "measure",
      kind: "partly-measured",
      badge: { icon: "circle", word: `${unmeasured.length} of ${crawled.length} not measured` },
      why: `${unmeasured.map((v) => `${v.name} ${size(v)}`).join(", ")} ${unmeasured.length === 1 ? "has" : "have"} no scores`,
      action: { kind: "measure", setId: set.id, measured: true },
    });
  }
  return out;
}

function reviewItems(set: CrawlSetSummary): InboxItem[] {
  const out: InboxItem[] = [];
  const base = { group: "review" as const, href: setHref(set.id), at: set.createdAt, setId: set.id };
  try {
    const fresh = readApi().loadSuggestions(set.id).filter((s) => s.status === "new").length;
    if (fresh > 0) {
      out.push({
        ...base,
        key: `suggestions:${set.id}`,
        kind: "suggestions",
        count: fresh,
        badge: { icon: "lightbulb", word: `${fresh} new` },
        title: `Suggested flows · ${setName(set)}`,
        why: "Ranked by score, grouped by feature · accept or reject each",
        action: { kind: "link", label: "Review", href: `${setHref(set.id)}/suggestions` },
      });
    }
  } catch {
    // No suggestions to read, or an overlay the read library refuses: the Suggestions tab says which.
  }
  const notFound = new Map<string, string[]>();
  for (const v of set.viewports) {
    if (!v.snapshotId || !set.members.some((m) => m.id === v.snapshotId)) continue;
    try {
      for (const w of readApi().loadWalkthroughs(v.snapshotId)?.walkthroughs ?? []) {
        if (w.status !== "not-found") continue;
        notFound.set(w.flowId, [...(notFound.get(w.flowId) ?? []), v.name]);
      }
    } catch {
      // An unreadable walkthroughs.json: the Features view shows the designed error.
    }
  }
  if (notFound.size > 0) {
    const [first, where] = [...notFound.entries()][0];
    const one = notFound.size === 1;
    out.push({
      ...base,
      key: `not-found:${set.id}`,
      kind: "not-found",
      count: notFound.size,
      flows: [...notFound.entries()].map(([id, where]) => ({ id, where })),
      badge: { icon: "x", word: one ? "Not found" : `${notFound.size} not found` },
      title: one ? `Flow ${first} · ${setName(set)}` : `${notFound.size} flows · ${setName(set)}`,
      why: one
        ? `The crawl ended without reaching it on ${where.join(" and ")}`
        : `The crawl ended without reaching ${[...notFound.keys()].slice(0, 3).join(", ")}${notFound.size > 3 ? " and more" : ""}`,
      action: { kind: "link", label: "Open flows", href: `${setHref(set.id)}/flows` },
    });
  }
  return out;
}

/** The set a crawl-set-chunk job runs, by its QueueJob. */
function jobTitle(job: JobStatus, queued: Map<string, QueueJob>, sets: Map<string, CrawlSetSummary>): { title: string; setId: string | null } {
  const q = queued.get(job.id);
  const set = q?.setId ? sets.get(q.setId) : undefined;
  const what = set ? setName(set) : q?.target ?? (job.lastRunDir ? job.lastRunDir.split(/[\\/]/).filter(Boolean).pop() ?? null : null);
  const parts = [KIND_LABEL[job.kind] ?? job.kind, what, job.member].filter((p): p is string => typeof p === "string" && p.length > 0);
  return { title: parts.join(" · "), setId: set?.id ?? null };
}

/** How many of the newest jobs are looked at for failures (the Jobs page's Recent list holds as many). */
const RECENT_JOBS = 10;

function jobItems(jobs: JobStatus[], queued: Map<string, QueueJob>, sets: Map<string, CrawlSetSummary>, now: number): InboxItem[] {
  const out: InboxItem[] = [];
  const newest = [...jobs].sort((a, b) => (b.queuedAt ?? "").localeCompare(a.queuedAt ?? ""));
  for (const job of newest) {
    if (job.state === "running" && notResponding(job, now)) {
      const { title, setId } = jobTitle(job, queued, sets);
      out.push({
        key: `job:${job.id}`, group: "jobs", kind: "not-responding", badge: { icon: "alert-triangle", word: "Not responding" }, title, href: `/jobs/${encodeURIComponent(job.id)}`,
        at: job.heartbeatAt ?? job.startedAt ?? job.queuedAt, why: "No heartbeat for over 2 minutes. Its process may have stopped; the Jobs page checks it every 10 s.",
        action: { kind: "link", label: "Open job", href: `/jobs/${encodeURIComponent(job.id)}` }, setId, job: toPublicJob(job),
      });
    }
  }
  const finished = newest.filter((j) => j.state === "done" || j.state === "failed" || j.state === "cancelled").slice(0, RECENT_JOBS);
  for (const job of finished) {
    if (job.state !== "failed") continue;
    const { title, setId } = jobTitle(job, queued, sets);
    const code = job.error?.code ?? "internal";
    out.push({
      key: `job:${job.id}`, group: "jobs", kind: "failed", badge: { icon: "alert-triangle", word: (ERROR_TEXT[code] ?? ERROR_TEXT.internal).title }, title, href: `/jobs/${encodeURIComponent(job.id)}`,
      at: job.finishedAt ?? job.queuedAt, why: job.finishedAt ? `Finished ${formatTime(job.finishedAt)}` : "Failed",
      action: { kind: "link", label: "Open job", href: `/jobs/${encodeURIComponent(job.id)}` }, setId, job: toPublicJob(job),
    });
  }
  return out;
}

/** "1 job is not responding" / "2 sets are not measured": count, then the verb that agrees with it. */
function counted(n: number, one: string, many: string, verbOne: string, verbMany: string): string {
  return `${n} ${n === 1 ? one : many} ${n === 1 ? verbOne : verbMany}`;
}

/** One plain sentence, worst first (graft 3). */
function verdictOf(items: InboxItem[]): string {
  if (items.length === 0) return "Nothing needs attention.";
  const n = (k: string) => items.filter((i) => i.kind === k).length;
  const parts: string[] = [];
  if (n("not-responding")) parts.push(counted(n("not-responding"), "job", "jobs", "is not responding", "are not responding"));
  if (n("failed")) parts.push(counted(n("failed"), "job", "jobs", "failed", "failed"));
  if (n("unreadable")) parts.push(counted(n("unreadable"), "set", "sets", "cannot be read", "cannot be read"));
  if (n("unfinished")) parts.push(counted(n("unfinished"), "crawl", "crawls", "is unfinished", "are unfinished"));
  if (n("running")) parts.push(counted(n("running"), "crawl", "crawls", "is running", "are running"));
  if (n("stale")) parts.push(counted(n("stale"), "set has", "sets have", "stale scores", "stale scores"));
  const unmeasured = n("not-measured") + n("partly-measured");
  if (unmeasured) parts.push(counted(unmeasured, "set", "sets", "is not fully measured", "are not fully measured"));
  const review = n("suggestions") + n("not-found");
  if (review) parts.push(counted(review, "set has", "sets have", "flows to review", "flows to review"));
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

function byNewest(a: InboxItem, b: InboxItem): number {
  return (b.at ?? "").localeCompare(a.at ?? "");
}

/**
 * The inbox, read once per request (the shell's tab count and the home page share it). `now` is the
 * clock the heartbeat rule compares with.
 */
export const loadInbox = cache((): Inbox => {
  let listing: CrawlSetListing[];
  let others: SnapshotSummary[];
  try {
    ({ sets: listing, others } = listRuns());
  } catch {
    return { kind: "unreadable" };
  }
  const sets = listing.filter((s): s is CrawlSetSummary => s.readable);
  const byId = new Map(sets.map((s) => [s.id, s]));
  let jobs: JobStatus[] = [];
  const queued = new Map<string, QueueJob>();
  let running: RunningCard | null = null;
  let runningCount = 0;
  let queuedCount = 0;
  try {
    const api = readApi();
    jobs = api.listJobs();
    const q = api.loadQueue();
    q.jobs.forEach((j) => queued.set(j.id, j));
    // The count the shell has always shown beside Jobs: the active (queued or running) jobs.
    runningCount = api.listJobs({ active: true }).length;
    queuedCount = jobs.filter((j) => j.state === "queued").length;
    const r = q.status.find((s) => s.state === "running") ?? jobs.find((j) => j.state === "running") ?? null;
    if (r) {
      const p = r.progress;
      running = {
        title: jobTitle(r, queued, byId).title,
        states: typeof p?.states === "number" ? p.states : null,
        frontier: typeof p?.frontier === "number" ? p.frontier : null,
        cycle: r.cycle,
        done: typeof p?.done === "number" ? p.done : null,
        total: typeof p?.total === "number" && p.total > 0 ? p.total : null,
      };
    }
  } catch {
    // A job or queue file that cannot be read: the Jobs page shows the designed error; the inbox shows the sets.
  }

  const items: InboxItem[] = [...jobItems(jobs, queued, byId, Date.now())];
  const stalledCount = items.filter((i) => i.kind === "not-responding").length;
  for (const s of listing) {
    if (!s.readable) {
      items.push({
        key: `unreadable:${s.id}`, group: "crawls", kind: "unreadable", badge: { icon: "alert-triangle", word: "Could not read" }, title: s.id, href: null, at: s.createdAt,
        why: "Its set.json is missing or is not a crawl set manifest.", action: { kind: "none" }, setId: null,
      });
      continue;
    }
    const b = setBadges(s);
    items.push(...crawlItems(s, b), ...scoreItems(s, b), ...reviewItems(s));
  }
  const groups = GROUPS.map((g) => ({ ...g, items: items.filter((i) => i.group === g.id).sort(byNewest) })).filter((g) => g.items.length > 0);
  const ordered = groups.flatMap((g) => g.items);
  const latest = sets.slice(0, 5).map((s) => ({ id: s.id, target: s.target, role: s.role, createdAt: s.createdAt, badges: setBadges(s) }));
  return {
    kind: "ok",
    groups,
    total: ordered.length,
    sets: new Set(ordered.map((i) => i.setId ?? i.key)).size,
    verdict: verdictOf(ordered),
    running,
    runningCount,
    stalledCount,
    queuedCount,
    latest,
    setCount: listing.length,
    listing,
    others,
  };
});

/** Whether target `t` has a Priorities editor (a slug target). */
export const hasPriorities = (t: string): boolean => isTargetSlug(t);

export interface QualitySummary {
  /** Readable sets with at least one crawled member. */
  sets: number;
  /** Sets with at least one member checked (`ariadne check` wrote its findings). */
  checked: number;
  /** Checked sets with findings, newest first: name, id and how many findings. */
  withFindings: { id: string; name: string; findings: number }[];
}

/**
 * The inbox's quiet Quality line (pass 3, promised since pass 1): how many sets were checked and which have
 * findings. It reads each crawled member's findings the way the set page's Quality line does
 * (loadRunQuality), only on the inbox page, never for the shell's counts.
 */
export function qualitySummary(listing: CrawlSetListing[]): QualitySummary {
  let sets = 0;
  let checked = 0;
  const withFindings: QualitySummary["withFindings"] = [];
  for (const s of listing) {
    if (!s.readable) continue;
    const crawled = s.viewports.filter((v) => v.snapshotId && isSnapshotId(v.snapshotId) && s.members.some((m) => m.id === v.snapshotId));
    if (crawled.length === 0) continue;
    sets++;
    let any = false;
    let found = 0;
    for (const v of crawled) {
      try {
        const q = loadRunQuality(v.snapshotId!);
        if (q.findings.status === "available") {
          any = true;
          found += q.findings.data.findings.length;
        }
      } catch {
        // an unreadable findings file counts as not checked here; the set's Quality tab says why
      }
    }
    if (any) checked++;
    if (found > 0) withFindings.push({ id: s.id, name: setName(s), findings: found });
  }
  return { sets, checked, withFindings };
}
