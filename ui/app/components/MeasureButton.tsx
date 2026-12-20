"use client";
// MeasureButton (G1 brief view 5b, rule (f); ui-measure-action): "Measure" when there are no scores,
// "Re-measure" when there are (the crawl set page: "Measure set" / "Re-measure set"). Pressing it
// sends one same-origin JSON POST to /api/measure; the server spawns `ariadne measure --background`
// and answers {ok, jobId}. The job is then followed with useJob() and shown with JobProgress (inline),
// the one polling hook and progress component (ui-scaffold-guards): nothing here polls on its own.
// On 'done' the page's server data is refreshed (router.refresh()), which clears the stale badge.
//
// While a job is queued or running the button stays focusable but aria-disabled (focus stays on it).
// A refused POST shows the designed text of its JobErrorCode ('running' also links to the running
// job); a failed job shows JobProgress's designed state. Never error.message or stderr.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { JobErrorCode } from "../../../src/jobs.ts";
import { ERROR_TEXT } from "@/lib/job-messages";
import { isTerminal, type PublicJob } from "@/lib/public-job";
import { useJob } from "@/lib/use-job";
import { Icon } from "./Icon";
import { JobProgress } from "./JobProgress";
import "./MeasureButton.css";

const JOB_ID_RE = /^\d{8}T\d{6}Z-[a-z0-9]{4}$/;
const ERROR_CODES = new Set(Object.keys(ERROR_TEXT));

interface Refusal {
  code: JobErrorCode;
  /** The active job a 'running' refusal names. */
  jobId: string | null;
}

/** The job's inline progress block; mounted once per job id, so useJob() starts fresh for each job. */
function MeasureJob({ initial, jobId, onRunAgain, onActive }: {
  initial: PublicJob | null;
  jobId: string;
  onRunAgain: () => void;
  onActive: (active: boolean) => void;
}) {
  const router = useRouter();
  const { job, missing, cancelling, cancelError, cancel } = useJob(jobId, initial);
  const state = job?.state ?? null;
  const refreshed = useRef(false);

  useEffect(() => {
    onActive(!missing && (state === null || !isTerminal(state)));
    if (state === "done" && !refreshed.current) {
      refreshed.current = true;
      router.refresh();
    }
  }, [state, missing, onActive, router]);

  if (missing) {
    return (
      <section className="job-progress panel inline" aria-label="Job status">
        <p className="job-error-title">{ERROR_TEXT["not-found"].title}</p>
        <p className="job-message">{ERROR_TEXT["not-found"].message}</p>
      </section>
    );
  }
  if (!job) {
    return (
      <section className="job-progress panel inline" aria-label="Job status">
        <p className="job-message">Starting.</p>
      </section>
    );
  }
  return (
    <>
      <JobProgress job={job} size="inline" cancelling={cancelling} cancelError={cancelError} onCancel={cancel} onRunAgain={onRunAgain} />
      <p className="measure-job-link">
        <a href={`/jobs/${encodeURIComponent(job.id)}`}>Open job page</a>
        {job.state === "done" && <span className="muted"> · The table has been refreshed.</span>}
      </p>
    </>
  );
}

export interface MeasureButtonProps {
  /** The snapshot or crawl set id, as the read library lists it. */
  id: string;
  kind: "snapshot" | "set";
  /** Scores exist (the label reads "Re-measure"). */
  measured: boolean;
  /** The active measure job of this id when the page was rendered. */
  initialJob: PublicJob | null;
  /** Where several buttons share a page (the inbox): the set's name, read after the label by a screen reader. */
  context?: string;
  /** The button's text when given (drift-measure-action: "Measure this snapshot"); otherwise built as below. */
  label?: string;
}

export function MeasureButton({ id, kind, measured, initialJob, context, label: givenLabel }: MeasureButtonProps) {
  const [jobId, setJobId] = useState<string | null>(initialJob?.id ?? null);
  const [initial, setInitial] = useState<PublicJob | null>(initialJob);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [posting, setPosting] = useState(false);
  const [active, setActive] = useState(initialJob !== null && !isTerminal(initialJob.state));
  const busy = posting || (jobId !== null && active);
  const label = givenLabel ?? `${measured ? "Re-measure" : "Measure"}${kind === "set" ? " set" : ""}`;

  const start = async () => {
    if (busy) return;
    setPosting(true);
    setRefusal(null);
    try {
      const res = await fetch("/api/measure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; jobId?: unknown; error?: { code?: unknown } } | null;
      if (res.ok && body?.ok && typeof body.jobId === "string" && JOB_ID_RE.test(body.jobId)) {
        setInitial(null);
        setActive(true);
        setJobId(body.jobId);
      } else {
        const code = typeof body?.error?.code === "string" && ERROR_CODES.has(body.error.code) ? (body.error.code as JobErrorCode) : "internal";
        const other = typeof body?.jobId === "string" && JOB_ID_RE.test(body.jobId) ? body.jobId : null;
        setRefusal({ code, jobId: other });
      }
    } catch {
      setRefusal({ code: "internal", jobId: null });
    } finally {
      setPosting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn measure-btn"
        aria-disabled={busy ? "true" : undefined}
        data-measure-button
        onClick={() => void start()}
      >
        <Icon name="refresh-cw" />
        {label}
        {context && <span className="sr-only">: {context}</span>}
      </button>
      {(jobId !== null || refusal !== null) && (
        <div className="measure-progress" data-measure-progress>
          {refusal && (
            <section className="job-progress panel inline" aria-label="Measure not started" data-refusal={refusal.code}>
              <p className="job-message">
                <span className="badge badge-failed">
                  <Icon name="alert-triangle" />
                  {ERROR_TEXT[refusal.code].title}
                </span>
              </p>
              <p className="job-message" role="alert">
                {ERROR_TEXT[refusal.code].message}
              </p>
              {refusal.code === "running" && refusal.jobId && (
                <div className="job-actions">
                  <a className="btn" href={`/jobs/${encodeURIComponent(refusal.jobId)}`}>
                    Open the running job
                  </a>
                </div>
              )}
            </section>
          )}
          {!refusal && jobId !== null && (
            <MeasureJob key={jobId} jobId={jobId} initial={initial} onRunAgain={() => void start()} onActive={setActive} />
          )}
        </div>
      )}
    </>
  );
}
