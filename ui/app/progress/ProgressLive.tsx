"use client";
// The live parts of /progress (G1 item 7). Job state comes only from useJob() (the one polling hook,
// ui-scaffold-guards) and is shown with JobProgress; the lists around it are server-rendered and are
// refreshed on the same beat by a GET re-render (router.refresh(); SEC MOD-3: never a Server Action).
// Nothing here counts chunks or reads a file.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CoverageCountsView } from "@/app/components/Badges";
import { JobBadge, JobProgress } from "@/app/components/JobProgress";
import { ERROR_TEXT, errorText } from "@/lib/job-messages";
import { isTerminal, type PublicJob } from "@/lib/public-job";
import { NOT_RESPONDING_MS, notResponding, SLOW_POLL_MS } from "@/lib/job-health";
import { POLL_MS, useJob } from "@/lib/use-job";
import type { JobStatus } from "../../../src/jobs.ts";

type CoverageCounts = NonNullable<NonNullable<JobStatus["progress"]>["coverage"]>;

/**
 * While anything is queued or running, re-renders the page's server data once per POLL_MS (GET), or
 * once per SLOW_POLL_MS when the only active job is not responding (`slow`).
 */
export function ProgressRefresher({ active, slow = false }: { active: boolean; slow?: boolean }) {
  const router = useRouter();
  const every = slow ? SLOW_POLL_MS : POLL_MS;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), every);
    return () => clearInterval(t);
  }, [active, every, router]);
  return null;
}

type Progress = NonNullable<JobStatus["progress"]>;

/**
 * The running card's one progress source (ui-crawl-progress fix): the member's checkpoint when the
 * server could read it, else the job's own progress. With a checkpoint, JobProgress is handed
 * { phase, done: explored states, total: null, frontier, coverage } without `states`, so its bar reads
 * "<explored> states explored", the same number as the "States explored" tile.
 */
export function cardProgress(checkpoint: JobStatus["progress"], job: Progress | null): { forBar: Progress | null; explored: number | null; states: number | null } {
  if (checkpoint) {
    const { states, ...rest } = checkpoint;
    return { forBar: rest, explored: checkpoint.done, states: typeof states === "number" ? states : null };
  }
  if (!job) return { forBar: null, explored: null, states: null };
  return { forBar: job, explored: typeof job.states === "number" ? job.states : job.done, states: typeof job.states === "number" ? job.states : null };
}

/** Re-renders the page's server data (GET) whenever `key` changes after the first render. */
function useRefreshOn(key: string) {
  const router = useRouter();
  const last = useRef(key);
  useEffect(() => {
    if (key === last.current) return;
    last.current = key;
    router.refresh();
  }, [key, router]);
}

export interface SetLabel {
  id: string;
  target: string;
  role: string;
}

/**
 * "Running now": the running job through useJob and JobProgress (full: kind, phase, member, cycle,
 * progress bar, Cancel through /api/jobs/<id>), then the running member's checkpoint facts, which
 * the server reads (loadProgress) and refreshes with the page.
 */
export function RunningCard({ initial, set, checkpoint, checkpointTooLarge = false }: {
  initial: PublicJob;
  set: SetLabel | null;
  checkpoint: JobStatus["progress"];
  checkpointTooLarge?: boolean;
}) {
  // A job that reads running but sent no heartbeat past the crash rule is polled every 10 s, not every second.
  const quiet = notResponding(initial);
  const { job, missing, cancelling, cancelError, cancel } = useJob(initial.id, initial, { pollMs: quiet ? SLOW_POLL_MS : POLL_MS });
  const current = job ?? initial;
  const stalled = notResponding(current);
  useRefreshOn(missing ? "missing" : current.state);
  const one = cardProgress(checkpoint, current.progress);
  const live = one.forBar;
  const coverage: CoverageCounts | undefined = live?.coverage;
  return (
    <div className="running-card" data-running-job={current.id}>
      {stalled && (
        <div className="notice" data-state="not-responding">
          {/* Pass 3: the verdict says what to do; the notice says only what this card shows and how often it checks. */}
          <p>
            <strong>Not responding.</strong> No heartbeat for over {NOT_RESPONDING_MS / 60_000} minutes; <code>ariadne jobs list</code> or the
            worker marks it crashed. This page now checks it every {SLOW_POLL_MS / 1000} s.
          </p>
          {/* Pass 2: a secondary action, the same cancel as the card's own button (one POST to /api/jobs/<id>). */}
          <p className="verdict-actions">
            <button
              type="button"
              className="btn btn-quiet"
              aria-disabled={cancelling ? "true" : undefined}
              onClick={() => {
                if (!cancelling) void cancel();
              }}
              data-cancel-stalled
            >
              Cancel the stalled job
            </button>
            <a className="btn btn-quiet" href={`/jobs/${encodeURIComponent(current.id)}`}>
              Open job
            </a>
          </p>
        </div>
      )}
      <JobProgress job={{ ...current, progress: live }} size="full" cancelling={cancelling} cancelError={cancelError} onCancel={cancel} details={false} />
      {checkpointTooLarge && (
        <p className="notice" data-state="checkpoint-too-large">
          The member&apos;s checkpoint is larger than 64 MiB, so its live counts are not read here. The figures below come from
          the job&apos;s own progress.
        </p>
      )}
      <dl className="fact-tiles running-facts" aria-label="Running chunk">
        <div className="fact-tile" data-fact="set">
          <dt>Set</dt>
          <dd>{set ? <a href={`/sets/${encodeURIComponent(set.id)}`}>{`${set.target} · ${set.role}`}</a> : "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="job">
          <dt>Job</dt>
          <dd className="mono">
            <a href={`/jobs/${encodeURIComponent(current.id)}`}>{current.id}</a>
          </dd>
        </div>
        <div className="fact-tile" data-fact="member">
          <dt>Member</dt>
          <dd>{current.member ?? "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="cycle">
          <dt>Cycle</dt>
          <dd className="mono">{current.cycle}</dd>
        </div>
        <div className="fact-tile" data-fact="phase">
          <dt>Phase</dt>
          <dd>{live?.phase ?? "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="explored">
          <dt>States explored</dt>
          <dd className="mono">{one.explored ?? "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="states">
          <dt>States</dt>
          <dd className="mono">{one.states ?? "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="frontier">
          <dt>Frontier</dt>
          <dd className="mono">{typeof live?.frontier === "number" ? live.frontier : "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="coverage">
          <dt>Coverage</dt>
          <dd>{coverage ? <CoverageCountsView coverage={coverage} /> : "—"}</dd>
        </div>
        <div className="fact-tile" data-fact="log">
          <dt>Log</dt>
          <dd className="mono">
            <a href={`/jobs/${encodeURIComponent(current.id)}`}>jobs/{current.id}.log</a>
          </dd>
        </div>
      </dl>
      {missing && (
        <p className="job-message" role="status">
          {ERROR_TEXT["not-found"].title}. {ERROR_TEXT["not-found"].message}
        </p>
      )}
    </div>
  );
}

export interface RunningData {
  job: PublicJob;
  set: SetLabel | null;
  checkpoint: JobStatus["progress"];
  checkpointTooLarge: boolean;
}

/**
 * The "Running now" slot. While the server reports a running job, its card. When that job ends (done,
 * cancelled, failed) the next GET re-render reports none, and the card stays with the job's final
 * state from useJob (Cancelled, Done, the error's designed text) above `empty`, until another job runs.
 */
export function RunningSlot({ running, empty }: { running: RunningData | null; empty: ReactNode }) {
  const [last, setLast] = useState<RunningData | null>(running);
  useEffect(() => {
    if (running) setLast(running);
  }, [running]);
  const shown = running ?? last;
  return (
    <>
      {shown && (
        <RunningCard key={shown.job.id} initial={shown.job} set={shown.set} checkpoint={shown.checkpoint} checkpointTooLarge={shown.checkpointTooLarge} />
      )}
      {!running && empty}
    </>
  );
}

/**
 * A queued job's Cancel (in the queue table): useJob's cancel, so the POST goes through
 * /api/jobs/<id> (`ariadne jobs cancel`). Once the job leaves 'queued' its badge shows and the page
 * re-renders, which moves it to Recent or Running now.
 */
export function QueueCancel({ initial, label }: { initial: PublicJob; label: string }) {
  const { job, missing, cancelling, cancelError, cancel } = useJob(initial.id, initial);
  const current = job ?? initial;
  useRefreshOn(missing ? "missing" : current.state);
  if (missing) return <span>{ERROR_TEXT["not-found"].title}</span>;
  if (current.state !== "queued" || isTerminal(current.state)) return <JobBadge job={current} />;
  return (
    <>
      <button
        type="button"
        className="btn"
        aria-disabled={cancelling ? "true" : undefined}
        onClick={() => {
          if (!cancelling) void cancel();
        }}
      >
        Cancel<span className="sr-only"> {label}</span>
      </button>
      {cancelError && (
        <span role="alert" className="field-error">
          {errorText(cancelError).title}
        </span>
      )}
    </>
  );
}
