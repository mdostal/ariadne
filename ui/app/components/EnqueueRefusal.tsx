// A refused enqueue (ui-crawl-progress): the designed title and message of its JobErrorCode (rule (f)),
// or, for 'running', of its reason: the set already has a job ("Already running", with a link to that
// job), the queue is full ("Queue full", no job linked), or another add held the queue ("Queue busy",
// try again). Next to the control that asked. Never the server's or the CLI's text.
import type { JobErrorCode } from "../../../src/jobs.ts";
import { ENQUEUE_REFUSAL_TEXT, type EnqueueRefusalReason } from "@/lib/enqueue";
import { ERROR_TEXT } from "@/lib/job-messages";
import { Icon } from "./Icon";

export function EnqueueRefusal({ code, jobId, reason = null, label = "Not added to the queue" }: {
  code: JobErrorCode;
  jobId: string | null;
  reason?: EnqueueRefusalReason | null;
  label?: string;
}) {
  const t = code === "running" && reason ? ENQUEUE_REFUSAL_TEXT[reason] : ERROR_TEXT[code];
  return (
    <section className="job-progress panel inline" aria-label={label} data-refusal={code} data-reason={reason ?? undefined}>
      <p className="job-message">
        <span className="badge badge-failed">
          <Icon name="alert-triangle" />
          {t.title}
        </span>
      </p>
      <p className="job-message" role="alert">
        {t.message}
      </p>
      {code === "running" && reason !== "queue-full" && reason !== "queue-busy" && jobId && (
        <div className="job-actions">
          <a className="btn" href={`/jobs/${encodeURIComponent(jobId)}`}>
            Open the running job
          </a>
        </div>
      )}
    </section>
  );
}
