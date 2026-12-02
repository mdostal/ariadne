// Which designed state (G1 brief, rule (f)) a job is in, and its badge label. Plain functions, so
// server pages (titles) and client components (JobProgress) share them.
import { ERROR_TEXT, STATE_TEXT } from "./job-messages";
import type { PublicJob } from "./public-job";

export type JobView = "queued" | "running" | "cancel-requested" | "cancelled" | "done" | "failed";

export function jobView(job: PublicJob): JobView {
  if (job.state === "running") return job.cancelRequested ? "cancel-requested" : "running";
  return job.state;
}

/** The badge label: the state's label, or the error code's title for a failed job. */
export function jobLabel(job: PublicJob): string {
  switch (jobView(job)) {
    case "queued":
      return STATE_TEXT.queued.label;
    case "running":
      return STATE_TEXT.running.label;
    case "cancel-requested":
      return STATE_TEXT.cancelRequested.label;
    case "cancelled":
      return STATE_TEXT.cancelled.label;
    case "done":
      return STATE_TEXT.done.label;
    case "failed":
      return ERROR_TEXT[job.error?.code ?? "internal"].title;
  }
}
