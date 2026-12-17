// The browser side of POST /api/queue (ui-crawl-progress): one same-origin JSON POST, the answer
// reduced to a job id or a designed JobErrorCode. Used by the Crawl progress form and by the job
// page's Run again / Resume. Never shows the server's text; there is none to show.
import type { JobErrorCode } from "../../src/jobs.ts";
import { ENQUEUE_REFUSAL_REASONS, type EnqueueRefusalReason } from "./enqueue-argv";
import { ERROR_TEXT, type ErrorText } from "./job-messages";

export type { EnqueueRefusalReason };

/**
 * The designed text of each 'running' refusal reason (rule (f) style: title, message, never the
 * server's text). 'set-active' is the 'running' code's own text, with a link to the job it names.
 */
export const ENQUEUE_REFUSAL_TEXT: Readonly<Record<EnqueueRefusalReason, Pick<ErrorText, "title" | "message">>> = {
  "set-active": { title: ERROR_TEXT.running.title, message: ERROR_TEXT.running.message },
  "queue-full": {
    title: "Queue full",
    message: "Ten jobs are already queued, the most the UI adds. Nothing was added. Add this again once a queued job has started, or cancel one.",
  },
  "queue-busy": {
    title: "Queue busy",
    message: "Another job was being added to the queue at the same moment and took too long. Nothing was added. Try again.",
  },
};

const JOB_ID_RE = /^\d{8}T\d{6}Z-[a-z0-9]{4}$/;
const ERROR_CODES = new Set(Object.keys(ERROR_TEXT));

export interface EnqueueBody {
  action: "resume" | "new";
  setId: string;
  sessionLimitSec: number;
  maxChunks: number;
}

export type EnqueueResult = { ok: true; jobId: string } | { ok: false; code: JobErrorCode; jobId: string | null; reason: EnqueueRefusalReason | null };

export async function postEnqueue(body: EnqueueBody): Promise<EnqueueResult> {
  try {
    const res = await fetch("/api/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await res.json().catch(() => null)) as { ok?: boolean; jobId?: unknown; reason?: unknown; error?: { code?: unknown } } | null;
    if (res.ok && answer?.ok && typeof answer.jobId === "string" && JOB_ID_RE.test(answer.jobId)) return { ok: true, jobId: answer.jobId };
    const code = typeof answer?.error?.code === "string" && ERROR_CODES.has(answer.error.code) ? (answer.error.code as JobErrorCode) : "internal";
    const jobId = typeof answer?.jobId === "string" && JOB_ID_RE.test(answer.jobId) ? answer.jobId : null;
    const reason = code === "running" ? ENQUEUE_REFUSAL_REASONS.find((r) => r === answer?.reason) ?? null : null;
    return { ok: false, code, jobId: reason === "set-active" ? jobId : null, reason };
  } catch {
    return { ok: false, code: "internal", jobId: null, reason: null };
  }
}
