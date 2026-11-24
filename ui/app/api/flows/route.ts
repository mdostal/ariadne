// POST /api/flows {action: "accept" | "reject", setId, id, priority?} -> `ariadne flows accept|reject`
// (ui-suggestions-panel; G1 brief item 11). An overlay write is a sub-second CLI call, so the spawn is
// synchronous and answers the outcome; no job is registered. The UI never writes the overlay, a tracked
// file or suggestions.json itself: every write is this one CLI spawn, and the CLI holds the overlay lock.
// proxy.ts has already checked Host (every method) and, for this POST, Origin, Sec-Fetch-Site and
// Content-Type (403 / 415). Then (R15, SEC MOD-2), before any spawn:
//   a body of at most MAX_BODY bytes (Content-Length checked first, then the      else 413 field body
//   stream consumed with a cap, so a chunked body is capped too). This bounds what the route parses
//   and guarantees no spawn; it does not stop a large body being read: Next 16 buffers the whole body
//   for the proxy (up to its 10 MiB default) before the route runs.
//   UTF-8 JSON with exactly action, setId and id, and optionally priority          else 400 field body
//   action is accept or reject (export, rename, list are person-only or unused)   else 400 field action
//   setId has the crawl set id form and is a set listCrawlSets() lists (readable)  else 400 field setId
//   id matches ^[0-9a-f]{16}$                                                      else 400 field id
//   priority absent/null, or (accept only) an integer in [-100, 100]             else 400 field priority
// The spawn is runAriadne(pair, options, [id]) (ui/lib/ariadne.ts): an argv array of `--name=value`
// tokens, `--json`, then `--` and the id, no shell, ARIADNE_CALLER=ui. The answer carries the envelope's
// ok and error code only: never the CLI's message, stderr or a path.
import { NextResponse } from "next/server";
import type { JobErrorCode } from "../../../../src/jobs.ts";
import { runAriadne } from "@/lib/ariadne";
import { listCrawlSets } from "@/lib/read";
import { readCappedJson, TOO_LARGE } from "@/lib/request-body";
import { flowsCall, MAX_BODY, parseFlowsBody, type FlowsField } from "@/lib/suggestions";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const CODES: readonly JobErrorCode[] = ["stale-graph", "lock-held", "invalid-config", "not-found", "running", "cancelled", "crashed", "internal"];

function refuse(code: JobErrorCode, status: number, field?: FlowsField) {
  return NextResponse.json({ ok: false, error: { code }, ...(field ? { field } : {}) }, { status, headers: NO_STORE });
}

/** Whether `setId` names a crawl set the read library lists as readable (exact id match). */
function isListedSet(setId: string): boolean {
  return listCrawlSets().some((s) => s.readable && s.id === setId);
}

export async function POST(req: Request) {
  const body = await readCappedJson(req, MAX_BODY);
  if (body === TOO_LARGE) return refuse("invalid-config", 413, "body");
  const parsed = parseFlowsBody(body);
  if (!parsed.ok) return refuse("invalid-config", 400, parsed.field);
  try {
    if (!isListedSet(parsed.value.setId)) return refuse("invalid-config", 400, "setId");
  } catch {
    return refuse("internal", 500);
  }
  const call = flowsCall(parsed.value);
  const env = await runAriadne<unknown>(call.pair, call.options, call.positionals);
  if (env.ok) return NextResponse.json({ ok: true }, { headers: NO_STORE });
  const code: JobErrorCode = CODES.includes(env.error?.code as JobErrorCode) ? (env.error?.code as JobErrorCode) : "internal";
  const status = code === "not-found" ? 404 : code === "invalid-config" ? 400 : code === "lock-held" ? 409 : 502;
  return refuse(code, status);
}
