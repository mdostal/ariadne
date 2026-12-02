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
  internal: {
    title: "Something went wrong in Ariadne",
    message: "An unexpected error stopped the job. Nothing partial was saved. The job log has the details.",
    actions: ["copy-log"],
  },
};

/** The label and message of each non-failed state (rule (f)). */
export const STATE_TEXT = {
  queued: { label: "Queued", message: "Waiting to start." },
  running: { label: "Running", message: "" },
  cancelRequested: { label: "Cancel requested", message: "Stopping after the current step." },
  cancelled: { label: "Cancelled", message: "You cancelled this job. Nothing partial was saved." },
  done: { label: "Done", message: "" },
} as const;

export const KIND_LABEL: Readonly<Record<JobStatus["kind"], string>> = {
  measure: "Measure",
  "crawl-set-chunk": "Crawl chunk",
  "exemplar-batch": "Exemplar batch",
  "curves-derive": "Derive curves",
  "curves-accept": "Accept curves",
};
