"use client";
// Cancel on a "Needs you" row (pass 3 graft 5): the same cancel as the Jobs page's own button, through
// useJob (one same-origin POST to /api/jobs/<id>, the server runs `ariadne jobs cancel`). No new path and
// no new confirmation. A job that has stopped answering is polled every 10 s, as the Jobs page polls it;
// once the job leaves "running" its badge replaces the button, and focus (if the button had it) moves to
// that badge's box, so it is never dropped on the body.
import { useEffect, useRef } from "react";
import { ERROR_TEXT, errorText } from "@/lib/job-messages";
import { SLOW_POLL_MS } from "@/lib/job-health";
import type { PublicJob } from "@/lib/public-job";
import { useJob } from "@/lib/use-job";
import { JobBadge } from "./JobProgress";

export function JobCancel({ job: initial, label, quiet = true }: { job: PublicJob; label: string; quiet?: boolean }) {
  const { job, missing, cancelling, cancelError, cancel } = useJob(initial.id, initial, { pollMs: SLOW_POLL_MS });
  const current = job ?? initial;
  const box = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  const done = missing || (current.state !== "running" && current.state !== "queued");
  useEffect(() => {
    if (done && pressed.current) {
      pressed.current = false;
      box.current?.focus();
    }
  }, [done]);
  return (
    <span ref={box} className="job-cancel" tabIndex={-1} data-job-cancel-box={current.id}>
      {missing ? (
        <span className="why">{ERROR_TEXT["not-found"].title}</span>
      ) : done ? (
        <JobBadge job={current} />
      ) : (
        <>
          <button
            type="button"
            className={quiet ? "btn btn-quiet" : "btn"}
            aria-disabled={cancelling ? "true" : undefined}
            onClick={() => {
              if (cancelling) return;
              pressed.current = true;
              void cancel();
            }}
            data-job-cancel={current.id}
          >
            Cancel<span className="sr-only"> {label}</span>
          </button>
          {cancelError && (
            <span role="alert" className="field-error">
              {errorText(cancelError).title}
            </span>
          )}
        </>
      )}
    </span>
  );
}
