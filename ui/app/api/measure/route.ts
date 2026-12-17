// POST /api/measure {"id": "<snapshot or crawl set id>"} -> spawns `ariadne measure --background
// --json -- <id>` and answers {ok: true, jobId}; the page then polls /api/jobs/<jobId> (useJob).
// proxy.ts has already checked Host (every method) and, for this POST, Origin, Sec-Fetch-Site and
// Content-Type. Then (R15, SEC MOD-2, SEC MOD-7), before any spawn:
//   body {id} only                                         else 400 invalid-config
//   id matches MEASURE_ID_RE and is a listed snapshot/set  else 404 not-found
//   no active measure job for this id, fewer than two      else 409 running (+ the active jobId)
// The spawn is runAriadne(['measure', null], {background: true}, [id]): an argv array, no shell,
// with the id the read library listed. The response never carries the CLI's message or stderr.
import { NextResponse } from "next/server";
import { runAriadne } from "@/lib/ariadne";
import { activeMeasureJobs, isMeasureId, MAX_MEASURE_JOBS, measurableId, measureJobTarget } from "@/lib/measure";
import type { JobErrorCode } from "../../../../src/jobs.ts";
import { isJobId } from "@/lib/read";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function refuse(code: JobErrorCode, status: number, jobId?: string) {
  return NextResponse.json({ ok: false, error: { code }, ...(jobId && isJobId(jobId) ? { jobId } : {}) }, { status, headers: NO_STORE });
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return refuse("invalid-config", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 || typeof (body as { id?: unknown }).id !== "string") {
    return refuse("invalid-config", 400);
  }
  const requested = (body as { id: string }).id;
  if (!isMeasureId(requested)) return refuse("not-found", 404);
  let id: string | null;
  let active: ReturnType<typeof activeMeasureJobs>;
  try {
    id = measurableId(requested);
    active = id === null ? [] : activeMeasureJobs();
  } catch {
    return refuse("internal", 500);
  }
  if (id === null) return refuse("not-found", 404);
  const same = active.find((j) => measureJobTarget(j) === id);
  if (same) return refuse("running", 409, same.id);
  if (active.length >= MAX_MEASURE_JOBS) return refuse("running", 409);

  const env = await runAriadne<never>(["measure", null], { background: true }, [id]);
  if (env.ok && typeof env.jobId === "string" && isJobId(env.jobId)) {
    return NextResponse.json({ ok: true, jobId: env.jobId }, { headers: NO_STORE });
  }
  const code = env.ok ? "internal" : env.error?.code ?? "internal";
  return refuse(code, code === "running" ? 409 : code === "not-found" ? 404 : 500, code === "running" ? env.jobId : undefined);
}
