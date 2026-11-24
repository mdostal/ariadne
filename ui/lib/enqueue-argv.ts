// The enqueue request rules and the `queue add` options of POST /api/queue (ui-crawl-progress), as
// plain functions with no reads: ui/lib/queue.ts (server-only) re-exports them, and
// test/queue-ui-add.test.ts runs the exact argv they build against the real CLI.
import type { CliOptions } from "./ariadne";

/** SEC MOD-7: a UI job always stops after this many chunks at most (the body's maxChunks, 1-100, default 20). */
export const MAX_CHUNKS_MIN = 1;
export const MAX_CHUNKS_MAX = 100;
export const MAX_CHUNKS_DEFAULT = 20;
/** The session limit of each chunk, in seconds (60-14400, default 900: the G1 wireframe's value). */
export const SESSION_MIN = 60;
export const SESSION_MAX = 14400;
export const SESSION_DEFAULT = 900;
/** SEC MOD-7: no enqueue while this many jobs are queued. */
export const MAX_QUEUED = 10;
/** How many finished jobs "Recent" lists. */
export const RECENT_LIMIT = 10;

const BODY_KEYS = new Set(["action", "setId", "sessionLimitSec", "maxChunks"]);

export type EnqueueAction = "resume" | "new";

export interface EnqueueRequest {
  action: EnqueueAction;
  setId: string;
  sessionLimitSec: number;
  maxChunks: number;
}

export const intIn = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

/**
 * The enqueue body, or null for anything else: a JSON object with exactly the keys action ('resume'
 * or 'new') and setId (a string), and optionally sessionLimitSec (integer 60-14400, default 900) and
 * maxChunks (integer 1-100, default 20). Any other key (url, config, startUrl, args...) is refused.
 */
export function parseEnqueueBody(body: unknown): EnqueueRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => !BODY_KEYS.has(k))) return null;
  if (b.action !== "resume" && b.action !== "new") return null;
  if (typeof b.setId !== "string") return null;
  const sessionLimitSec = b.sessionLimitSec === undefined ? SESSION_DEFAULT : b.sessionLimitSec;
  const maxChunks = b.maxChunks === undefined ? MAX_CHUNKS_DEFAULT : b.maxChunks;
  if (!intIn(sessionLimitSec, SESSION_MIN, SESSION_MAX) || !intIn(maxChunks, MAX_CHUNKS_MIN, MAX_CHUNKS_MAX)) return null;
  return { action: b.action, setId: b.setId, sessionLimitSec, maxChunks };
}

/** Why a 'running' refusal happened (POST /api/queue `reason`, from the route's pre-check or the CLI's `data.reason`). */
export type EnqueueRefusalReason = "set-active" | "queue-full" | "queue-busy";
export const ENQUEUE_REFUSAL_REASONS: readonly EnqueueRefusalReason[] = ["set-active", "queue-full", "queue-busy"];

/**
 * The `queue add` options (SEC MOD-2): every value one `--name=value` token, in this order, always with
 * --max-chunks and --source=ui (SEC MOD-7). Ids only, no path (planner decisions on AC4 and AC5): the
 * CLI, called with --source=ui, refuses --config and --viewports and reads the set's set.json itself.
 * - Resume: `--set=<id>` (the set's own config).
 * - New: `--from-set=<id>` (a new set from that set's config and viewports).
 */
export function enqueueOptions(req: Pick<EnqueueRequest, "action" | "setId" | "sessionLimitSec" | "maxChunks">): CliOptions {
  return {
    ...(req.action === "resume" ? { set: req.setId } : { "from-set": req.setId }),
    mode: "full",
    "session-limit": String(req.sessionLimitSec),
    repeat: "until-empty",
    "max-chunks": String(req.maxChunks),
    source: "ui",
  };
}
