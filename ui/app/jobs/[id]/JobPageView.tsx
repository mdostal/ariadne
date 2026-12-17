"use client";
// The live part of /jobs/[id]: title row, JobProgress (full) and the facts table, all driven by
// useJob(), which polls once a second while the job is queued or running and stops at a terminal state.
// ui-crawl-progress supplies Run again / Resume for a crawl-set-chunk job whose set can be resumed
// (`resume`, from the server): both enqueue a resume of that set through POST /api/queue and open the
// new job's page; a refusal shows its designed text. A crashed crawl offers Resume only (rule (f)).
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { JobErrorCode } from "../../../../src/jobs.ts";
import { EnqueueRefusal } from "@/app/components/EnqueueRefusal";
import { JobBadge, JobProgress } from "@/app/components/JobProgress";
import { postEnqueue, type EnqueueRefusalReason } from "@/lib/enqueue";
import { jobLabel } from "@/lib/job-view";
import { KIND_LABEL } from "@/lib/job-messages";
import type { PublicJob } from "@/lib/public-job";
import { useJob } from "@/lib/use-job";

/** A UTC time of day, the same on the server and in the browser. */
function time(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : `${d.toISOString().slice(11, 19)} UTC`;
}

export function jobTitle(job: PublicJob): string {
  const kind = KIND_LABEL[job.kind] ?? job.kind;
  return job.member ? `${kind} · ${job.member}` : kind;
}

/** The resume body for this job's crawl set (lib/queue.ts resumeTargetFor); absent for other jobs. */
export interface JobResume {
  setId: string;
  sessionLimitSec: number;
  maxChunks: number;
}

export function JobPageView({ initial, resume = null }: { initial: PublicJob; resume?: JobResume | null }) {
  const router = useRouter();
  const { job: polled, missing, cancelling, cancelError, cancel } = useJob(initial.id, initial);
  const job = polled ?? initial;
  const [refusal, setRefusal] = useState<{ code: JobErrorCode; jobId: string | null; reason: EnqueueRefusalReason | null } | null>(null);
  const [posting, setPosting] = useState(false);
  const enqueue = resume
    ? () => {
        if (posting) return;
        setPosting(true);
        setRefusal(null);
        void postEnqueue({ action: "resume", ...resume }).then((r) => {
          setPosting(false);
          if (r.ok) router.push(`/jobs/${encodeURIComponent(r.jobId)}`);
          else setRefusal({ code: r.code, jobId: r.jobId, reason: r.reason });
        });
      }
    : undefined;
  const crashed = job.error?.code === "crashed";

  // The page title includes the state, so a tab switch tells the user what happened.
  const label = jobLabel(job);
  useEffect(() => {
    document.title = missing ? "Not found · Ariadne" : `${label} · Job ${job.id} · Ariadne`;
  }, [label, job.id, missing]);

  if (missing) {
    return (
      <>
        <h1 id="page-title">Not found</h1>
        <p>
          Nothing here: no job with this id in ARIADNE_HOME. <a href="/progress">Back to Jobs</a>
        </p>
      </>
    );
  }

  return (
    <>
      <div className="title-row">
        <h1 id="page-title">{jobTitle(job)}</h1>
        <JobBadge job={job} />
      </div>
      <JobProgress
        job={job}
        size="full"
        cancelling={cancelling}
        cancelError={cancelError}
        onCancel={cancel}
        onRunAgain={crashed ? undefined : enqueue}
        onResume={enqueue}
      />
      {refusal && <EnqueueRefusal code={refusal.code} jobId={refusal.jobId} reason={refusal.reason} />}
      <div className="table-scroll" tabIndex={0} role="region" aria-label="Job facts">
        <table className="facts job-facts">
          <caption className="sr-only">Job facts</caption>
          <thead>
            <tr>
              <th scope="col">Kind</th>
              <th scope="col">Queued</th>
              <th scope="col">Started</th>
              <th scope="col">Finished</th>
              <th scope="col">Exit code</th>
              <th scope="col">Last run</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">{job.kind}</td>
              <td className="mono">{time(job.queuedAt)}</td>
              <td className="mono">{time(job.startedAt)}</td>
              <td className="mono">{time(job.finishedAt)}</td>
              <td className="mono">{job.exitCode ?? "—"}</td>
              <td className="mono">
                {job.lastRunDir ? <a href={`/snapshots/${encodeURIComponent(job.lastRunDir)}/states`}>{job.lastRunDir}</a> : "—"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
