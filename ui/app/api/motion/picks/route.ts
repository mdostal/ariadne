// POST /api/motion/picks: the offer page's save (motion-offer-page; AC2, AC3, AC4). The UI never writes a file
// (R15): the route spawns `ariadne motion picks --json -- <snapshot id>` with the body on stdin, and the CLI checks
// everything again and writes motion-picks.json and, for picks marked "my default", house-defaults.yaml. proxy.ts has
// already checked forwarding headers, Host, Origin, Sec-Fetch-Site and Content-Type, as for every write route (and
// the per-launch UI token will be checked there too, for this route with the others). Then, before any spawn:
//   a body of at most MAX_BODY bytes (readCappedJson: Content-Length first, then the stream)   else 413 field body
//   UTF-8 JSON in the body's shape (ui/lib/motion-picks.ts, src/motion/picks-body.ts)           else 400 field <name>
// The CLI's answer becomes: 200 { ok, data: { written, date } }; 404 not-found (no such snapshot, no offer, no
// catalogue); 409 invalid-config with field motion-picks.json or house-defaults.yaml (an existing file its reader
// refuses is never replaced); 400 invalid-config (field <name> when it names one); 500 internal. The answer carries the
// envelope's code and field only: never the CLI's message, stderr or a path.
import { NextResponse } from "next/server";
import type { JobErrorCode } from "../../../../../src/jobs.ts";
import { runAriadne } from "@/lib/ariadne";
import { readCappedJson, TOO_LARGE } from "@/lib/request-body";
import { isPicksField, MAX_BODY, parseMotionPicksBody, picksCall, type PicksField, type PicksSaved } from "@/lib/motion-picks";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const FILE_FIELDS: readonly PicksField[] = ["motion-picks.json", "house-defaults.yaml"];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function refuse(code: JobErrorCode, status: number, field?: PicksField) {
  return NextResponse.json({ ok: false, error: { code }, ...(field ? { field } : {}) }, { status, headers: NO_STORE });
}

function isSaved(v: unknown): v is PicksSaved {
  if (typeof v !== "object" || v === null) return false;
  const d = v as { written?: unknown; date?: unknown };
  const w = d.written;
  const ok = Array.isArray(w) && (JSON.stringify(w) === '["motion-picks.json"]' || JSON.stringify(w) === '["motion-picks.json","house-defaults.yaml"]');
  return ok && typeof d.date === "string" && DATE_RE.test(d.date);
}

export async function POST(req: Request) {
  const body = await readCappedJson(req, MAX_BODY);
  if (body === TOO_LARGE) return refuse("invalid-config", 413, "body");
  const parsed = parseMotionPicksBody(body);
  if (!parsed.ok) return refuse("invalid-config", 400, parsed.problem.field);
  const call = picksCall(parsed.value);
  const env = await runAriadne<PicksSaved>(call.pair, call.options, call.positionals, { stdin: call.stdin });
  if (env.ok && isSaved(env.data)) {
    return NextResponse.json({ ok: true, data: { written: env.data.written, date: env.data.date } }, { headers: NO_STORE });
  }
  const code = env.ok ? "internal" : env.error?.code;
  const raw = (env as { field?: unknown }).field;
  const field = isPicksField(raw) ? raw : undefined;
  if (code === "not-found") return refuse("not-found", 404);
  if (code === "invalid-config" && field && FILE_FIELDS.includes(field)) return refuse("invalid-config", 409, field);
  if (code === "invalid-config") return refuse("invalid-config", 400, field);
  return refuse("internal", 500);
}
