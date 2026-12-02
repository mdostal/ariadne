// Whether a running job has gone quiet (ui-crawl-progress). Client-safe: no node imports. The CLI and
// the worker mark such a job failed/crashed (C9: a dead pid and no heartbeat for 120 s, or no heartbeat
// for 10 minutes); until one of them does, the UI says "not responding" and polls it slowly instead
// of once a second.

/** C9's crash window (CRASH_HEARTBEAT_SEC in src/jobs.ts, 120 s): no heartbeat for longer reads "not responding". */
export const NOT_RESPONDING_MS = 120_000;
/** How often a not-responding job is polled (and the page re-rendered for it). */
export const SLOW_POLL_MS = 10_000;

/** A running job whose last heartbeat (else its start) is older than NOT_RESPONDING_MS. */
export function notResponding(job: { state: string; heartbeatAt: string | null; startedAt: string | null; queuedAt: string }, now = Date.now()): boolean {
  if (job.state !== "running") return false;
  const beat = Date.parse(job.heartbeatAt ?? job.startedAt ?? job.queuedAt);
  return !Number.isFinite(beat) || now - beat > NOT_RESPONDING_MS;
}
