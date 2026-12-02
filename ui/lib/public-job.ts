// SEC MIN-3: what the UI's server hands to a browser about a job. error.message is dropped (the page
// shows only the designed text for error.code, never raw CLI or stderr text) and lastRunDir is
// reduced to the run id (the last path segment), so no absolute path leaves the server.
import type { JobErrorCode, JobStatus } from "../../src/jobs.ts";

export type PublicJob = Omit<JobStatus, "error" | "lastRunDir"> & {
  error: { code: JobErrorCode } | null;
  /** The run id (the run directory's name), not its path. */
  lastRunDir: string | null;
};

const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

export function toPublicJob(job: JobStatus): PublicJob {
  const { error, lastRunDir, ...rest } = job;
  const runId = typeof lastRunDir === "string" ? lastRunDir.split(/[\\/]/).filter(Boolean).pop() ?? null : null;
  return {
    ...rest,
    error: error ? { code: error.code } : null,
    lastRunDir: runId && RUN_ID_RE.test(runId) && !runId.includes("..") ? runId : null,
  };
}

export const TERMINAL_STATES: readonly JobStatus["state"][] = ["done", "failed", "cancelled"];

export function isTerminal(state: JobStatus["state"]): boolean {
  return TERMINAL_STATES.includes(state);
}
