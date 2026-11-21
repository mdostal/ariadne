// GET  /api/jobs/<id>  -> the job's public status (toPublicJob), read through the read library.
// POST /api/jobs/<id>  {"action":"cancel"} -> spawns `ariadne jobs cancel --json -- <id>`.
// proxy.ts has already checked Host (every method) and, for the POST, Origin and Content-Type.
import { NextResponse } from "next/server";
import { isJobId, type JobStatus } from "@ariadne/read";
import { runAriadne } from "@/lib/ariadne";
import { toPublicJob } from "@/lib/public-job";
import { readApi } from "@/lib/read";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function notFound() {
  return NextResponse.json({ ok: false, error: { code: "not-found" } }, { status: 404, headers: NO_STORE });
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isJobId(id)) return notFound();
  let job: JobStatus | null;
  try {
    job = readApi().loadJob(id);
  } catch {
    return NextResponse.json({ ok: false, error: { code: "internal" } }, { status: 500, headers: NO_STORE });
  }
  if (!job) return notFound();
  return NextResponse.json(toPublicJob(job), { headers: NO_STORE });
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isJobId(id)) return notFound();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid-config" } }, { status: 400, headers: NO_STORE });
  }
  if (!body || typeof body !== "object" || (body as { action?: unknown }).action !== "cancel" || Object.keys(body).length !== 1) {
    return NextResponse.json({ ok: false, error: { code: "invalid-config" } }, { status: 400, headers: NO_STORE });
  }
  const env = await runAriadne<JobStatus>(["jobs", "cancel"], {}, [id], req.signal);
  if (!env.ok || !env.data) {
    const code = env.error?.code ?? "internal";
    return NextResponse.json({ ok: false, error: { code } }, { status: code === "not-found" ? 404 : 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, data: toPublicJob(env.data) }, { headers: NO_STORE });
}
