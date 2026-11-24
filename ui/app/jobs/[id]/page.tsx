// /jobs/[id]: the job progress page (G1 brief, "Shell — Job progress page"). The id is validated
// before any read (unknown or malformed -> the 404 page). A status file that exists but cannot be
// read as a JobStatus gets the designed error panel (rule (g)), never its text or the exception.
// Only the toPublicJob projection reaches the browser, so error.message and the run directory's
// path never leave the server (SEC MIN-3).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { jobLabel } from "@/lib/job-view";
import { toPublicJob, type PublicJob } from "@/lib/public-job";
import { resumeTargetFor } from "@/lib/queue";
import { CorruptJobError, isJobId, readApi } from "@/lib/read";
import { JobPageView } from "./JobPageView";

export const dynamic = "force-dynamic";

type Loaded = { kind: "job"; job: PublicJob } | { kind: "missing" } | { kind: "unreadable" };

function load(id: string): Loaded {
  if (!isJobId(id)) return { kind: "missing" };
  try {
    const job = readApi().loadJob(id);
    return job ? { kind: "job", job: toPublicJob(job) } : { kind: "missing" };
  } catch (e) {
    if (e instanceof CorruptJobError) return { kind: "unreadable" };
    throw e;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const loaded = load(id);
  if (loaded.kind === "job") return { title: `${jobLabel(loaded.job)} · Job ${loaded.job.id} · Ariadne` };
  return { title: loaded.kind === "unreadable" ? "Could not read job · Ariadne" : "Not found · Ariadne" };
}

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = load(id);
  if (loaded.kind === "missing") notFound();
  const breadcrumb = (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li>
          <a href="/progress">Progress</a>
        </li>
        <li aria-current="page">Job {id}</li>
      </ol>
    </nav>
  );
  if (loaded.kind === "unreadable") {
    return (
      <>
        {breadcrumb}
        <h1>Could not read job status</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">
            The status file for this job is not a valid job status. The process that owns the job may be rewriting
            it, or the file was damaged. Nothing was changed.
          </p>
          <div className="job-actions">
            <a className="btn" href={`/jobs/${id}`}>
              Retry
            </a>
            <a className="btn" href="/">
              Back to Crawl sets
            </a>
          </div>
        </section>
      </>
    );
  }
  return (
    <>
      {breadcrumb}
      <JobPageView initial={loaded.job} resume={loaded.job.kind === "crawl-set-chunk" ? resumeTargetFor(loaded.job.id) : null} />
    </>
  );
}
