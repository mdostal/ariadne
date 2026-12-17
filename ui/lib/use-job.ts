"use client";
// useJob(id): the one job-polling surface (C9). Polls GET /api/jobs/<id> every 1000 ms while the job
// is queued or running and stops at done, failed or cancelled. cancel() sends one same-origin JSON
// POST; the server spawns `ariadne jobs cancel --json -- <id>`. ui-crawl-progress (2b) and
// ui-measure-action (3a) reuse this hook and build no polling of their own.
import { useCallback, useEffect, useState } from "react";
import type { JobErrorCode } from "../../src/jobs.ts";
import { isTerminal, type PublicJob } from "./public-job";

export const POLL_MS = 1000;

export interface UseJob {
  job: PublicJob | null;
  /** The job no longer exists (404). */
  missing: boolean;
  /** A cancel POST is in flight. */
  cancelling: boolean;
  /** The code of a failed cancel, shown with its designed message. */
  cancelError: JobErrorCode | null;
  cancel(): Promise<void>;
}

/**
 * `o.pollMs` (ui-crawl-progress) slows the poll down, e.g. for a job that reads running but has sent
 * no heartbeat past the crash rule ("not responding"); the default is POLL_MS.
 */
export function useJob(id: string, initial: PublicJob | null = null, o: { pollMs?: number } = {}): UseJob {
  const pollMs = o.pollMs ?? POLL_MS;
  const [job, setJob] = useState<PublicJob | null>(initial);
  const [missing, setMissing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<JobErrorCode | null>(null);
  const active = !missing && (job === null || !isTerminal(job.state));

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const tick = async () => {
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: "no-store", signal: controller.signal });
        if (stopped) return;
        if (res.status === 404) {
          setMissing(true);
          return;
        }
        if (res.ok) {
          const next = (await res.json()) as PublicJob;
          if (stopped) return;
          setJob(next);
          if (isTerminal(next.state)) return; // terminal: no further poll
        }
      } catch {
        if (stopped) return;
      }
      timer = setTimeout(tick, pollMs);
    };
    timer = setTimeout(tick, job === null ? 0 : pollMs);
    return () => {
      stopped = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
    // Restart only when the job starts or stops being active, not on every progress tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, active, pollMs]);

  const cancel = useCallback(async () => {
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: PublicJob; error?: { code?: JobErrorCode } } | null;
      if (res.ok && body?.ok && body.data) setJob(body.data);
      else setCancelError(body?.error?.code ?? "internal");
    } catch {
      setCancelError("internal");
    } finally {
      setCancelling(false);
    }
  }, [id]);

  return { job, missing, cancelling, cancelError, cancel };
}
