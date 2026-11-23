import "server-only";
// The Measure action's server side (ui-measure-action): which ids may be measured and which measure
// jobs are active. Reads only through @/lib/read (listSnapshots, listCrawlSets, listJobs); the CLI
// checks everything again, because it is the trust boundary (R15).
import { toPublicJob, type PublicJob } from "./public-job";
import { listCrawlSets, listSnapshots, readApi, type JobStatus } from "./read";

/** SEC MOD-2: no leading '-' or '.', at most 200 characters; '..' is refused too. */
export const MEASURE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
/** SEC MOD-7: at most this many measure jobs are queued or running at once (the CLI's MAX_MEASURE_JOBS). */
export const MAX_MEASURE_JOBS = 2;
/** C9's crash window: an active job with no sign of life for longer is left to the CLI to mark crashed. */
const STALE_MS = 120_000;

export function isMeasureId(v: unknown): v is string {
  return typeof v === "string" && MEASURE_ID_RE.test(v) && !v.includes("..");
}

/**
 * `id` exactly as the read library lists it, a v2 snapshot (listSnapshots) or a readable crawl set
 * (listCrawlSets), or null. The CLI gets this listed id, never the request's text as a path.
 */
export function measurableId(id: string): string | null {
  if (!isMeasureId(id)) return null;
  const snapshot = listSnapshots().find((s) => s.id === id);
  if (snapshot) return snapshot.id;
  const set = listCrawlSets().find((s) => s.readable && s.id === id);
  return set ? set.id : null;
}

/** The snapshot or set id a measure job measures: the last segment of its lastRunDir. */
export function measureJobTarget(job: JobStatus): string | null {
  return toPublicJob(job).lastRunDir;
}

function alive(job: JobStatus, now: number): boolean {
  const at = Date.parse((job.state === "running" ? job.heartbeatAt ?? job.startedAt : null) ?? job.queuedAt);
  return Number.isFinite(at) && now - at <= STALE_MS;
}

/** The queued or running measure jobs that show a sign of life (a heartbeat, or a queue time, in the crash window). */
export function activeMeasureJobs(now = Date.now()): JobStatus[] {
  return readApi()
    .listJobs({ active: true })
    .filter((j) => j.kind === "measure" && alive(j, now));
}

/** The active measure job of snapshot or set `id`, for a page to show on load; null when none or unreadable. */
export function activeMeasureJobFor(id: string): PublicJob | null {
  try {
    const job = activeMeasureJobs().find((j) => measureJobTarget(j) === id);
    return job ? toPublicJob(job) : null;
  } catch {
    return null;
  }
}
