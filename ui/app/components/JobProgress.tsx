"use client";
// JobProgress: every designed state of a long action (G1 brief, rule (f)): queued, running with
// progress, cancel requested, cancelled, done, and failed per JobErrorCode. Two sizes: "inline"
// under the button that started the job, and "full" on /jobs/[id]. It renders only the designed
// texts in lib/job-messages.ts, never error.message or stderr (the projection it gets has none).
// The state comes from useJob(); ui-crawl-progress (2b) and ui-measure-action (3a) reuse both.
import { useEffect, useRef, useState } from "react";
import type { JobErrorCode } from "../../../src/jobs.ts";
import { errorText, KIND_LABEL, STATE_TEXT, waitingMessage, type JobAction } from "@/lib/job-messages";
import { jobLabel, jobView, type JobView } from "@/lib/job-view";
import type { PublicJob } from "@/lib/public-job";
import { Icon, type IconName } from "./Icon";

const BADGE: Record<JobView, { icon: IconName; className: string }> = {
  queued: { icon: "clock", className: "badge-queued" },
  running: { icon: "play", className: "badge-running" },
  "cancel-requested": { icon: "circle-dashed", className: "badge-cancel-requested" },
  cancelled: { icon: "square", className: "badge-cancelled" },
  done: { icon: "check", className: "badge-done" },
  failed: { icon: "alert-triangle", className: "badge-failed" },
};

export function JobBadge({ job }: { job: PublicJob }) {
  const b = BADGE[jobView(job)];
  return (
    <span className={`badge ${b.className}`}>
      <Icon name={b.icon} />
      {jobLabel(job)}
    </span>
  );
}

function seconds(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
}

function ProgressBar({ job }: { job: PublicJob }) {
  const p = job.progress;
  const total = p && typeof p.total === "number" && p.total > 0 ? p.total : null;
  if (p && total !== null) {
    const done = Math.max(0, Math.min(p.done, total));
    const pct = (done / total) * 100;
    return (
      <div className="job-bar-row">
        <div
          className="job-bar"
          role="progressbar"
          aria-label="Job progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <rect className="track" x="0" y="0" width="100" height="8" />
            <rect className="fill" x="0" y="0" width={pct} height="8" />
          </svg>
        </div>
        <span className="job-count">
          {done} of {total}
        </span>
      </div>
    );
  }
  const text = p
    ? `${p.states ?? p.done} states explored${typeof p.frontier === "number" ? ` · frontier ${p.frontier}` : ""}`
    : "Starting";
  return (
    <div className="job-bar-row">
      <div className="job-bar" role="progressbar" aria-label="Job progress" aria-valuetext={text}>
        <svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <rect className="track" x="0" y="0" width="100" height="8" />
          <rect className="sweep" x="0" y="0" width="30" height="8" />
        </svg>
      </div>
      <span className="job-count">{text}</span>
    </div>
  );
}

export interface JobProgressProps {
  job: PublicJob;
  size?: "full" | "inline";
  /** A cancel POST is in flight. */
  cancelling?: boolean;
  /** The code of a failed cancel; its designed title and message are shown. */
  cancelError?: JobErrorCode | null;
  onCancel?: () => void;
  /** Supplied by the view that can start the job again (measure, crawl); without it "Run again" is not shown. */
  onRunAgain?: () => void;
  /** Supplied by the crawl views; without it "Resume" is not shown. */
  onResume?: () => void;
  /** The frontier / states / coverage line under the bar; the Jobs page's running card shows them as facts instead (pass 3: each number once). */
  details?: boolean;
}

export function JobProgress({ job, size = "full", cancelling = false, cancelError = null, onCancel, onRunAgain, onResume, details = true }: JobProgressProps) {
  const view = jobView(job);
  const [copied, setCopied] = useState(false);
  const logPath = `jobs/${job.id}.log`;

  const actionFor = (a: JobAction) => {
    switch (a) {
      case "run-again":
        return onRunAgain ? (
          <button key={a} type="button" className="btn" onClick={onRunAgain}>
            Run again
          </button>
        ) : null;
      case "resume":
        return onResume ? (
          <button key={a} type="button" className="btn" onClick={onResume}>
            Resume
          </button>
        ) : null;
      case "see-progress":
        return (
          <a key={a} className="btn" href="/progress">
            See Crawl progress
          </a>
        );
      case "open-running":
        return (
          <a key={a} className="btn" href="/progress">
            Open the running job
          </a>
        );
      case "back-to-sets":
        return (
          <a key={a} className="btn" href="/sets">
            Back to Sets
          </a>
        );
      case "copy-log":
        return (
          <button
            key={a}
            type="button"
            className="btn"
            onClick={() => {
              navigator.clipboard?.writeText(logPath).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            Copy log path
          </button>
        );
    }
  };

  let message: string;
  let actions: JobAction[] = [];
  switch (view) {
    case "queued":
      message = waitingMessage(job.waitingFor, job.backoff?.waitingFor) ?? STATE_TEXT.queued.message;
      break;
    case "running":
      // The full size shows the phase in its facts line; the inline size has no facts line.
      message = !job.progress ? "Starting." : size === "inline" ? `Phase: ${job.progress.phase}` : "";
      break;
    case "cancel-requested":
      message = STATE_TEXT.cancelRequested.message;
      break;
    case "cancelled":
      message = STATE_TEXT.cancelled.message;
      actions = ["run-again"];
      break;
    case "done": {
      const s = seconds(job.startedAt, job.finishedAt);
      message = s === null ? "Finished." : `Finished in ${s} s.`;
      break;
    }
    case "failed": {
      const t = errorText(job.error?.code);
      message = t.message;
      actions = t.actions;
      break;
    }
  }

  const canCancel = view === "queued" || view === "running";
  const showCancel = canCancel || view === "cancel-requested";
  const cancelDisabled = !canCancel || cancelling;
  const p = job.progress;

  // Focus after Cancel (keyboard.focus-after-action; integration-fixes-6): the Cancel button goes once the
  // job reads cancelled (or ends otherwise), which would drop focus to the page. When it held focus then,
  // focus moves to the first action that replaces it (Run again), else to this block itself.
  const actionsRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLElement>(null);
  const cancelHadFocus = useRef(false);
  useEffect(() => {
    if (showCancel || !cancelHadFocus.current) return;
    cancelHadFocus.current = false;
    const now = document.activeElement;
    if (now && now !== document.body && now.isConnected) return; // focus went somewhere on purpose
    const action = actionsRef.current?.querySelector<HTMLElement>("button, a[href]");
    if (action) return action.focus();
    statusRef.current?.setAttribute("tabindex", "-1");
    statusRef.current?.focus();
  }, [showCancel]);

  return (
    <section className={`job-progress panel ${size}`} aria-label="Job status" ref={statusRef}>
      {size === "inline" && (
        <p className="job-message">
          <JobBadge job={job} />
        </p>
      )}
      {size === "full" && (
        <dl className="job-meta">
          <div>
            <dt>Kind</dt>
            <dd>{KIND_LABEL[job.kind] ?? job.kind}</dd>
          </div>
          {p && (
            <div>
              <dt>Phase</dt>
              <dd>{p.phase}</dd>
            </div>
          )}
          {job.member && (
            <div>
              <dt>Member</dt>
              <dd>{job.member}</dd>
            </div>
          )}
          <div>
            <dt>Cycle</dt>
            <dd>{job.cycle}</dd>
          </div>
        </dl>
      )}
      {view === "failed" && <p className="job-error-title">{errorText(job.error?.code).title}</p>}
      {message && <p className="job-message">{message}</p>}
      {(view === "running" || view === "cancel-requested") && <ProgressBar job={job} />}
      {details && p && (view === "running" || view === "cancel-requested") && (p.frontier !== undefined || p.coverage) && (
        <p className="job-details">
          {[
            typeof p.frontier === "number" ? `frontier ${p.frontier}` : null,
            typeof p.states === "number" ? `states ${p.states}` : null,
            p.coverage ? `complete ${p.coverage.complete} · partial ${p.coverage.partial} · unexplored ${p.coverage.unexplored}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {(showCancel || actions.length > 0) && (
        <div className="job-actions" ref={actionsRef}>
          {showCancel && (
            <button
              type="button"
              className="btn"
              aria-disabled={cancelDisabled ? "true" : undefined}
              onFocus={() => {
                cancelHadFocus.current = true;
              }}
              onBlur={(e) => {
                // Focus moved to another control: not ours to move back. (Removal gives no relatedTarget.)
                if (e.relatedTarget) cancelHadFocus.current = false;
              }}
              onClick={() => {
                if (!cancelDisabled && onCancel) onCancel();
              }}
            >
              {view === "cancel-requested" ? "Cancel requested" : "Cancel"}
            </button>
          )}
          {actions.map(actionFor)}
          {copied && <span role="status">Copied {logPath}</span>}
        </div>
      )}
      {cancelError && (
        <p className="job-message" role="alert">
          <strong>{errorText(cancelError).title}.</strong> {errorText(cancelError).message}
        </p>
      )}
      <p className="sr-only" aria-live="polite">
        {`Job ${jobLabel(job).toLowerCase()}`}
      </p>
    </section>
  );
}
