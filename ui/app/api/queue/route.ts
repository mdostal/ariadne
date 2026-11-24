// POST /api/queue {"action": "resume" | "new", "setId": "<crawl set id>", "sessionLimitSec": 60-14400,
// "maxChunks": 1-100} -> spawns `ariadne queue add ... --source=ui --json` and answers {ok: true, jobId};
// the page then polls /api/jobs/<jobId> (useJob). ui-crawl-progress (G1 item 7).
// proxy.ts has already checked Host (every method) and, for this POST, Origin, Sec-Fetch-Site and
// Content-Type. Then (R15, SEC MOD-2, SEC MOD-7), before any spawn:
//   body: exactly action and setId, optionally sessionLimitSec and maxChunks,    else 400 invalid-config
//         each in range (maxChunks default 20); any other key (url, config, ...)
//   setId is a crawl set listCrawlSets() lists (readable)                        else 400 invalid-config
//   resume: the set is mode full and not complete                             else 400 invalid-config
//   resume: no queued or running job already targets the set                    else 409 running (+ jobId)
//   fewer than 10 jobs queued                                                    else 409 running
// Those 409s are a fast pre-check: `queue add --source=ui` re-checks both rules under
// ARIADNE_HOME/queue/add.lock, so concurrent requests cannot both enqueue (its 'running' is a 409 too).
// Every 'running' answer names its `reason`: 'set-active' (with that job's id), 'queue-full' (no job
// linked) or 'queue-busy' (the CLI's add lock stayed held; try again).
// The argv names the listed set id only (planner decisions on AC4/AC5): Resume `--set=<id>`, Start-new
// `--from-set=<id>`; the CLI reads that set's set.json itself. Built by lib/enqueue-argv.ts and run with
// runAriadne(['queue','add'], options): one `--name=value` token per value, always --max-chunks and
// --source=ui, no shell. The response never carries the CLI's message, stderr or any path.
import { NextResponse } from "next/server";
import { runAriadne } from "@/lib/ariadne";
import { canResume, ENQUEUE_REFUSAL_REASONS, enqueueOptions, enqueueRefusal, listedSet, parseEnqueueBody, type EnqueueRefusalReason } from "@/lib/queue";
import { isJobId, isSetId } from "@/lib/read";
import type { JobErrorCode } from "../../../../src/jobs.ts";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function refuse(code: JobErrorCode, status: number, jobId?: string | null, reason?: EnqueueRefusalReason | null) {
  return NextResponse.json(
    { ok: false, error: { code }, ...(reason ? { reason } : {}), ...(jobId && isJobId(jobId) ? { jobId } : {}) },
    { status, headers: NO_STORE },
  );
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return refuse("invalid-config", 400);
  }
  const request = parseEnqueueBody(body);
  if (!request || !isSetId(request.setId)) return refuse("invalid-config", 400);
  let refusal: ReturnType<typeof enqueueRefusal> = null;
  let listedId = "";
  try {
    const set = listedSet(request.setId);
    if (!set) return refuse("invalid-config", 400);
    listedId = set.id;
    if (request.action === "resume" && !canResume(set)) return refuse("invalid-config", 400);
    refusal = enqueueRefusal(request);
  } catch {
    return refuse("internal", 500);
  }
  if (refusal) return refuse("running", 409, refusal.jobId, refusal.reason);

  const env = await runAriadne<{ reason?: unknown }>(["queue", "add"], enqueueOptions({ ...request, setId: listedId }));
  if (env.ok && typeof env.jobId === "string" && isJobId(env.jobId)) {
    return NextResponse.json({ ok: true, jobId: env.jobId }, { headers: NO_STORE });
  }
  const code = env.ok ? "internal" : env.error?.code ?? "internal";
  const status = code === "running" ? 409 : code === "not-found" ? 404 : code === "invalid-config" ? 400 : code === "lock-held" ? 409 : 500;
  // 'running' from the CLI: it re-checked the SEC MOD-7 rules under its add lock (data.reason says which).
  const reason = ENQUEUE_REFUSAL_REASONS.find((r) => r === env.data?.reason) ?? null;
  return refuse(code, status, code === "running" && reason === "set-active" ? env.jobId : null, code === "running" ? reason : null);
}
