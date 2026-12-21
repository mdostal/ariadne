// The G1 brief's designed texts for long actions (cross-view rule (f)). The UI shows only these: never
// error.message, stderr or a stack trace. Every view that runs a job uses this table through JobProgress.
import type { JobErrorCode, JobStatus } from "../../src/jobs.ts";

export type JobAction = "run-again" | "see-progress" | "copy-log" | "back-to-sets" | "open-running" | "resume";

export interface ErrorText {
  title: string;
  message: string;
  actions: JobAction[];
}

export const ERROR_TEXT: Readonly<Record<JobErrorCode, ErrorText>> = {
  "stale-graph": {
    title: "Snapshot changed during the run",
    message:
      "The crawl wrote new states while this job was reading the snapshot. Nothing was saved. Run it again when the crawl chunk has finished.",
    actions: ["run-again"],
  },
  "lock-held": {
    title: "Another crawl holds the lock",
    message: "Only one crawl runs on this machine at a time, and one is running now. This job did not start.",
    actions: ["see-progress"],
  },
  "invalid-config": {
    title: "Config or snapshot failed validation",
    message: "Ariadne could not use the config or snapshot files for this job. Nothing ran. The job log has the details.",
    actions: ["copy-log"],
  },
  "not-found": {
    title: "Not found",
    message: "The snapshot, crawl set or item this job refers to no longer exists. It may have been deleted or renamed.",
    actions: ["back-to-sets"],
  },
  running: {
    title: "Already running",
    message: "A job for this is already queued or running, or the job limit is reached. No second job was started.",
    actions: ["open-running"],
  },
  cancelled: {
    title: "Cancelled",
    message: "You cancelled this job. Nothing partial was saved.",
    actions: ["run-again"],
  },
  crashed: {
    title: "Job stopped unexpectedly",
    message:
      "The job's process ended before it finished. A crawl can resume from its last checkpoint; a measure can be run again.",
    actions: ["run-again", "resume"],
  },
  "app-unreachable": {
    title: "The app could not be reached",
    message:
      "Ariadne waited for the app to answer with its version and it never did, so the crawl chunk did not run. Check that the app is up, then run it again.",
    actions: ["run-again"],
  },
  "sign-in-failed": {
    title: "Sign-in kept failing",
    message:
      "Ariadne tried to sign in before the crawl chunk and failed every time until it gave up, so the next chunk did not run. The job log has the details.",
    actions: ["copy-log"],
  },
  internal: {
    title: "Something went wrong in Ariadne",
    message: "An unexpected error stopped the job. Nothing partial was saved. The job log has the details.",
    actions: ["copy-log"],
  },
};

/** An error code is shown only when it is a short slug, the shape every code of ERROR_TEXT has. */
const CODE_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * The designed text of a failed job's error code. No code is the internal error. A code this UI has no
 * text for (a status file written by a newer Ariadne) gets a generic designed text that names the code,
 * never error.message, so no failed job can break the page that shows it (integration-fixes-3).
 */
export function errorText(code: unknown): ErrorText {
  if (code === undefined || code === null) return ERROR_TEXT.internal;
  if (typeof code === "string" && Object.hasOwn(ERROR_TEXT, code)) return ERROR_TEXT[code as JobErrorCode];
  const shown = typeof code === "string" && CODE_RE.test(code) ? code : null;
  return {
    title: shown ? `Job failed with error code ${shown}` : "Job failed with an unrecognised error",
    message: `This version of Ariadne has no text for ${shown ? "this error code" : "this job's error"}; the job may have been run by a newer version. The job log has the details.`,
    actions: ["copy-log"],
  };
}

/** The label and message of each non-failed state (rule (f)). */
export const STATE_TEXT = {
  queued: { label: "Queued", message: "Waiting to start." },
  running: { label: "Running", message: "" },
  cancelRequested: { label: "Cancel requested", message: "Stopping after the current step." },
  cancelled: { label: "Cancelled", message: "You cancelled this job. Nothing partial was saved." },
  done: { label: "Done", message: "" },
} as const;

/** What a queued job waits for (JobStatus.waitingFor, falling back to legacy backoff.waitingFor), in the UI's words; null when it waits for nothing. */
export function waitingMessage(w: JobStatus["waitingFor"], legacy?: string | null): string | null {
  if (w) {
    const what =
      w.reason === "version"
        ? "Waiting for the app to answer with its version"
        : w.reason === "sign-in"
          ? "Waiting to sign in again"
          : "Waiting for the machine to be less busy";
    const since = new Date(w.since);
    return Number.isNaN(since.getTime()) ? `${what}.` : `${what} since ${since.toLocaleTimeString()}.`;
  }
  const text = typeof legacy === "string" ? legacy.trim() : "";
  return text ? (/[.!?]$/.test(text) ? text : `${text}.`) : null;
}

export const KIND_LABEL: Readonly<Record<JobStatus["kind"], string>> = {
  measure: "Measure",
  "crawl-set-chunk": "Crawl chunk",
  "exemplar-batch": "Exemplar batch",
  "curves-derive": "Derive curves",
  "curves-accept": "Accept curves",
};
