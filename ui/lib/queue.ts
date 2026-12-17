import "server-only";
// The run queue's server side in the UI (ui-crawl-progress): the enqueue request rules of
// POST /api/queue (R15, SEC MOD-2, SEC MOD-7) and the data /progress and /jobs/[id] render. Reads only
// through @/lib/read (listCrawlSets, loadQueue, loadProgress); the CLI checks every
// argument again, because it is the trust boundary.
//
// The request names a set id and two numbers, nothing else, and the argv carries the same: the CLI
// reads the set's set.json for the config and viewports (planner decisions on AC4/AC5). No path or
// free text from a request ever reaches the argv, and no path is ever sent to a browser. The request rules and the argv options
// themselves are plain functions in ./enqueue-argv.ts (re-exported here), so a unit test can run the
// exact argv against the real CLI.
export * from "./enqueue-argv";
import {
  intIn, MAX_CHUNKS_DEFAULT, MAX_CHUNKS_MAX, MAX_CHUNKS_MIN, MAX_QUEUED, RECENT_LIMIT, SESSION_DEFAULT, SESSION_MAX, SESSION_MIN, type EnqueueRefusalReason, type EnqueueRequest,
} from "./enqueue-argv";
import { formatTime } from "./format";
import { toPublicJob, type PublicJob } from "./public-job";
import {
  CheckpointTooLargeError, listCrawlSets, loadProgress, loadQueue, readApi, type CrawlSetSummary, type CoverageCounts, type JobStatus, type QueueJob,
} from "./read";

/** The readable crawl set `setId` exactly as listCrawlSets() lists it, or null. */
export function listedSet(setId: string): CrawlSetSummary | null {
  return listCrawlSets().find((s): s is CrawlSetSummary => s.readable && s.id === setId) ?? null;
}

/** Whether set `set` can be resumed from the queue: a full-mode set that is not complete (the queue runs full-mode chunks). */
export function canResume(set: Pick<CrawlSetSummary, "mode" | "status">): boolean {
  return set.mode === "full" && set.status !== "complete";
}

const isActive = (s: JobStatus): boolean => s.state === "queued" || s.state === "running";

/**
 * SEC MOD-7 refusals, from loadQueue(), for a fast 409 (the CLI checks both again under its add lock,
 * which closes the race between two requests): the active (queued or running) job that already targets
 * `setId` (checked for a resume), or a full queue (MAX_QUEUED queued jobs). Null when the job may be added.
 */
export function enqueueRefusal(req: Pick<EnqueueRequest, "action" | "setId">): { reason: EnqueueRefusalReason; jobId: string | null } | null {
  const q = loadQueue();
  if (req.action === "resume") {
    const i = q.status.findIndex((s, k) => isActive(s) && q.jobs[k]?.setId === req.setId);
    if (i >= 0) return { reason: "set-active", jobId: q.status[i].id };
  }
  // A full queue names no job: no other set's job is linked.
  if (q.status.filter((s) => s.state === "queued").length >= MAX_QUEUED) return { reason: "queue-full", jobId: null };
  return null;
}

// ---------- what /progress renders ----------

/** A crawl set as the progress view names it: never a path. */
export interface SetRef {
  id: string;
  target: string;
  role: string;
  createdAt: string;
}

export interface QueueRow {
  job: PublicJob;
  setId: string | null;
  set: SetRef | null;
  repeat: string;
}

export interface MemberRow {
  name: string;
  size: string;
  /** SnapshotSummary.chunksCompleted exactly as listCrawlSets() reports it; null while the member has no snapshot. */
  chunksCompleted: number | null;
  /** States and coverage: the running member's checkpoint (live), else its summary. */
  states: number | null;
  coverage: CoverageCounts | null;
  crawl: string;
}

export interface RunningView {
  job: PublicJob;
  set: SetRef | null;
  /** The running member's checkpoint progress (loadProgress), or null when it has none yet. */
  checkpoint: JobStatus["progress"];
  /** The checkpoint is over loadProgress's 64 MiB cap (the designed "too large" notice). */
  checkpointTooLarge: boolean;
}

export interface SetChoice {
  id: string;
  label: string;
  mode: string;
  canResume: boolean;
}

export interface ProgressData {
  running: RunningView | null;
  members: { set: SetRef; rows: MemberRow[] } | null;
  queued: QueueRow[];
  recent: QueueRow[];
  sets: SetChoice[];
  /**
   * Pass 3 (the merged Jobs list): the other active jobs listJobs() knows that the run queue does not hold
   * (a measure job, say), so every job the Jobs tab counts is on the page once. Running ones only beyond
   * the queue's own running job; their set is the one their job names, else none.
   */
  others: QueueRow[];
}

function setRef(s: CrawlSetSummary): SetRef {
  return { id: s.id, target: s.target, role: s.role, createdAt: s.createdAt };
}

function repeatText(job: QueueJob): string {
  const until = job.repeat.until === "once" ? "once" : "until empty";
  return job.repeat.maxChunks === null ? until : `${until} · max ${job.repeat.maxChunks}`;
}

function size(v: { width: number; height: number; hasTouch: boolean }): string {
  return `${v.width}×${v.height}${v.hasTouch ? " touch" : ""}`;
}

/**
 * Everything /progress shows, read once per render: the queue (loadQueue), the sets (listCrawlSets),
 * and the running member's live counts from its checkpoint (loadProgress), never from listSnapshots
 * (graph.json lags a resumed crawl). Chunks completed come only from SnapshotSummary.chunksCompleted.
 */
export function progressData(): ProgressData {
  const q = loadQueue();
  const sets = listCrawlSets().filter((s): s is CrawlSetSummary => s.readable);
  let all: JobStatus[] = [];
  try {
    all = readApi().listJobs();
  } catch {
    // The queue's jobs are listed either way; a job file that cannot be read is the job page's designed error.
  }
  const byId = new Map(sets.map((s) => [s.id, s]));
  const rows: QueueRow[] = q.status.map((status, i) => {
    const job = q.jobs[i];
    const set = job.setId === null ? undefined : byId.get(job.setId);
    return { job: toPublicJob(status), setId: job.setId, set: set ? setRef(set) : null, repeat: repeatText(job) };
  });

  const runningRow = rows.find((r) => r.job.state === "running") ?? null;
  let running: RunningView | null = null;
  let members: ProgressData["members"] = null;
  if (runningRow) {
    const set = runningRow.setId === null ? undefined : byId.get(runningRow.setId);
    const member = set?.viewports.find((v) => v.name === runningRow.job.member) ?? null;
    let checkpoint: JobStatus["progress"] = null;
    let checkpointTooLarge = false;
    try {
      checkpoint = member?.snapshotId ? loadProgress(member.snapshotId) : null;
    } catch (e) {
      if (!(e instanceof CheckpointTooLargeError)) throw e;
      checkpointTooLarge = true;
    }
    running = { job: runningRow.job, set: runningRow.set, checkpoint, checkpointTooLarge };
    if (set) {
      members = {
        set: setRef(set),
        rows: set.viewports.map((v) => {
          const summary = set.members.find((m) => m.id === v.snapshotId);
          const live = v.name === runningRow.job.member ? checkpoint : null;
          return {
            name: v.name,
            size: size(v),
            chunksCompleted: summary ? summary.chunksCompleted : null,
            states: live?.states ?? summary?.states ?? null,
            coverage: live?.coverage ?? summary?.coverage ?? null,
            crawl: v.name === runningRow.job.member ? "running" : summary?.status ?? v.status,
          };
        }),
      };
    }
  }
  const inQueue = new Set(rows.map((r) => r.job.id));
  const others: QueueRow[] = all
    .filter((j) => !inQueue.has(j.id) && (j.state === "running" || j.state === "queued"))
    .map((j) => ({ job: toPublicJob(j), setId: null, set: null, repeat: "—" }));
  return {
    running,
    members,
    others,
    queued: rows.filter((r) => r.job.state === "queued"),
    recent: rows.filter((r) => r.job.state !== "queued" && r.job.state !== "running").slice(0, RECENT_LIMIT),
    sets: sets.map((s) => ({
      id: s.id,
      label: `${s.target} · ${s.role} · ${formatTime(s.createdAt)}`,
      mode: s.mode,
      canResume: canResume(s),
    })),
  };
}

/** What the job page needs to offer Run again / Resume for a crawl-set-chunk job: the enqueue body for its set. */
export interface ResumeTarget {
  setId: string;
  sessionLimitSec: number;
  maxChunks: number;
}

/**
 * The resume body for crawl-set-chunk job `jobId` (the carryover: the job page shows Run again / Resume
 * only when a handler is supplied): its QueueJob's set, if that set is listed and can be resumed, with
 * the job's own session limit and chunk cap when they are in the UI's ranges (else the defaults).
 */
export function resumeTargetFor(jobId: string): ResumeTarget | null {
  try {
    const q = loadQueue();
    const job = q.jobs.find((j) => j.id === jobId);
    if (!job || job.kind !== "crawl-set-chunk" || job.setId === null) return null;
    const set = listedSet(job.setId);
    if (!set || !canResume(set)) return null;
    const arg = job.args.find((a) => a.startsWith("--session-limit="));
    const sec = arg === undefined ? Number.NaN : Number(arg.slice("--session-limit=".length));
    const max = job.repeat.maxChunks;
    return {
      setId: set.id,
      sessionLimitSec: intIn(sec, SESSION_MIN, SESSION_MAX) ? sec : SESSION_DEFAULT,
      maxChunks: intIn(max, MAX_CHUNKS_MIN, MAX_CHUNKS_MAX) ? max : MAX_CHUNKS_DEFAULT,
    };
  } catch {
    return null;
  }
}
