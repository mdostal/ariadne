"use client";
// "Start or resume" (G1 item 7, block 4): a set (a select of the listed crawl sets), "Resume this set"
// or "Start a new set from this set's config", the session limit and "Stop after n chunks". Submitting
// sends one same-origin JSON POST to /api/queue with {action, setId, sessionLimitSec, maxChunks} and
// nothing else: the server builds the `queue add` argv from the set's set.json. The returned job is
// followed with useJob() and shown with JobProgress (inline), the one polling hook and progress
// component (ui-scaffold-guards). A refusal shows its designed text next to the form.
//
// Native controls with visible labels and the allowed range in the label text; field errors are
// linked with aria-describedby (G1 item 7, keyboard and accessibility).
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { JobErrorCode } from "../../../src/jobs.ts";
import { EnqueueRefusal } from "@/app/components/EnqueueRefusal";
import { JobProgress } from "@/app/components/JobProgress";
import { postEnqueue, type EnqueueRefusalReason, type EnqueueBody } from "@/lib/enqueue";
import { ERROR_TEXT } from "@/lib/job-messages";
import { useJob } from "@/lib/use-job";

export interface SetOption {
  id: string;
  label: string;
  canResume: boolean;
}

export interface FormLimits {
  sessionMin: number;
  sessionMax: number;
  sessionDefault: number;
  chunksMin: number;
  chunksMax: number;
  chunksDefault: number;
}

/** The enqueued job's inline progress; mounted once per job id, so useJob() starts fresh for each job. */
function EnqueuedJob({ jobId, onRunAgain, onResume }: { jobId: string; onRunAgain: () => void; onResume?: () => void }) {
  const router = useRouter();
  const { job, missing, cancelling, cancelError, cancel } = useJob(jobId, null);
  const key = missing ? "missing" : job?.state ?? "loading";
  const last = useRef(key);
  useEffect(() => {
    // The page's lists follow the job: re-render the server data (GET) on each state change.
    if (key === last.current) return;
    last.current = key;
    router.refresh();
  }, [key, router]);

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
  // A crawl that crashed is resumed, not run again (rule (f)): only Resume is offered then.
  const crashed = job.error?.code === "crashed";
  return (
    <>
      <JobProgress
        job={job}
        size="inline"
        cancelling={cancelling}
        cancelError={cancelError}
        onCancel={cancel}
        onRunAgain={crashed ? undefined : onRunAgain}
        onResume={onResume}
      />
      <p className="enqueue-job-link">
        <a href={`/jobs/${encodeURIComponent(job.id)}`}>Open job page</a>
      </p>
    </>
  );
}

function parseWhole(text: string, min: number, max: number): number | null {
  if (!/^\d{1,6}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= min && n <= max ? n : null;
}

export function EnqueueForm({ sets, initialSetId, limits }: { sets: SetOption[]; initialSetId: string | null; limits: FormLimits }) {
  const router = useRouter();
  const ids = useId();
  const first = sets.find((s) => s.id === initialSetId) ?? sets[0] ?? null;
  const [setId, setSetId] = useState<string>(first?.id ?? "");
  const [action, setAction] = useState<EnqueueBody["action"]>(first?.canResume ? "resume" : "new");
  const [session, setSession] = useState(String(limits.sessionDefault));
  const [chunks, setChunks] = useState(String(limits.chunksDefault));
  const [touched, setTouched] = useState(false);
  const [posting, setPosting] = useState(false);
  const [refusal, setRefusal] = useState<{ code: JobErrorCode; jobId: string | null; reason: EnqueueRefusalReason | null } | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [lastBody, setLastBody] = useState<EnqueueBody | null>(null);

  const chosen = sets.find((s) => s.id === setId) ?? null;
  const resumeAllowed = chosen?.canResume === true;
  const sessionValue = parseWhole(session, limits.sessionMin, limits.sessionMax);
  const chunksValue = parseWhole(chunks, limits.chunksMin, limits.chunksMax);
  const sessionError = touched && sessionValue === null;
  const chunksError = touched && chunksValue === null;

  const send = async (body: EnqueueBody) => {
    setPosting(true);
    setRefusal(null);
    const r = await postEnqueue(body);
    setPosting(false);
    setLastBody(body);
    if (r.ok) {
      setJobId(r.jobId);
      router.refresh();
    } else {
      setRefusal({ code: r.code, jobId: r.jobId, reason: r.reason });
    }
  };

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTouched(true);
    if (posting || !chosen || sessionValue === null || chunksValue === null) return;
    const act = action === "resume" && !resumeAllowed ? "new" : action;
    void send({ action: act, setId: chosen.id, sessionLimitSec: sessionValue, maxChunks: chunksValue });
  };

  if (sets.length === 0) {
    return (
      <p className="empty">
        No crawl sets yet. Create one with <code>ariadne queue add --config &lt;file&gt; --viewports desktop,tablet,mobile --mode full --session-limit 900</code>.
      </p>
    );
  }

  const resumeHint = `${ids}-resume-hint`;
  const sessionHint = `${ids}-session-error`;
  const chunksHint = `${ids}-chunks-error`;
  return (
    <>
      <form className="enqueue-form" onSubmit={submit} noValidate aria-label="Start or resume a crawl">
        <div className="enqueue-field">
          <label htmlFor={`${ids}-set`}>Set</label>
          <select
            id={`${ids}-set`}
            name="setId"
            value={setId}
            onChange={(e) => {
              const next = sets.find((s) => s.id === e.target.value);
              setSetId(e.target.value);
              if (next && !next.canResume) setAction("new");
            }}
          >
            {sets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="enqueue-choice">
          <legend>What to queue</legend>
          <label>
            <input
              type="radio"
              name="action"
              value="resume"
              checked={action === "resume" && resumeAllowed}
              disabled={!resumeAllowed}
              aria-describedby={resumeAllowed ? undefined : resumeHint}
              onChange={() => setAction("resume")}
            />
            Resume this set
          </label>
          <label>
            <input type="radio" name="action" value="new" checked={action === "new" || !resumeAllowed} onChange={() => setAction("new")} />
            Start a new set from this set&apos;s config
          </label>
          {!resumeAllowed && (
            <p id={resumeHint} className="muted">
              Only a full-mode crawl set that is not complete can be resumed from the queue.
            </p>
          )}
        </fieldset>
        <div className="enqueue-field">
          <label htmlFor={`${ids}-session`}>
            Session limit in seconds ({limits.sessionMin}–{limits.sessionMax})
          </label>
          <input
            id={`${ids}-session`}
            name="sessionLimitSec"
            type="number"
            inputMode="numeric"
            min={limits.sessionMin}
            max={limits.sessionMax}
            step={1}
            value={session}
            aria-invalid={sessionError ? "true" : undefined}
            aria-describedby={sessionError ? sessionHint : undefined}
            onChange={(e) => setSession(e.target.value)}
          />
          {sessionError && (
            <p id={sessionHint} className="field-error">
              Enter a whole number of seconds from {limits.sessionMin} to {limits.sessionMax}.
            </p>
          )}
        </div>
        <div className="enqueue-field">
          <label htmlFor={`${ids}-chunks`}>
            Stop after this many chunks ({limits.chunksMin}–{limits.chunksMax})
          </label>
          <input
            id={`${ids}-chunks`}
            name="maxChunks"
            type="number"
            inputMode="numeric"
            min={limits.chunksMin}
            max={limits.chunksMax}
            step={1}
            value={chunks}
            aria-invalid={chunksError ? "true" : undefined}
            aria-describedby={chunksError ? chunksHint : undefined}
            onChange={(e) => setChunks(e.target.value)}
          />
          {chunksError && (
            <p id={chunksHint} className="field-error">
              Enter a whole number of chunks from {limits.chunksMin} to {limits.chunksMax}.
            </p>
          )}
        </div>
        <div className="job-actions">
          <button type="submit" className="btn btn-solid" aria-disabled={posting ? "true" : undefined}>
            Add to queue
          </button>
        </div>
      </form>
      {(refusal !== null || jobId !== null) && (
        <div className="enqueue-result" data-enqueue-result>
          {refusal && <EnqueueRefusal code={refusal.code} jobId={refusal.jobId} reason={refusal.reason} />}
          {!refusal && jobId !== null && lastBody && (
            <EnqueuedJob
              key={jobId}
              jobId={jobId}
              onRunAgain={() => void send(lastBody)}
              onResume={lastBody.action === "resume" ? () => void send(lastBody) : undefined}
            />
          )}
        </div>
      )}
    </>
  );
}
