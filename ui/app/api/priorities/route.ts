// POST /api/priorities {target, match: {route} | {feature}, weight}  -> `ariadne priorities set`
// DELETE /api/priorities {target, id}                                 -> `ariadne priorities rm`
// (ui-priorities-editor; G1 brief item 8). The UI never writes the overlay itself: every write is one
// CLI spawn, and the CLI holds the overlay lock for its read-modify-write, so two saves at once never
// lose an update. proxy.ts has already checked Host (every method) and, for both methods, Origin,
// Sec-Fetch-Site and Content-Type. Then (R15, SEC MOD-2, MOD-9), before any spawn:
//   a body of at most MAX_BODY bytes (Content-Length checked first, the stream
//   read with a cap, so a chunked body is capped too)                             else 413 field body
//   UTF-8 JSON with exactly the keys above                                         else 400 field body
//   target matches the slug rule                                                  else 400 field target
//   route: 1-200 characters, well-formed, no control/format character, at most 8 '*';
//   feature: 1-300 characters, well-formed, no control/format character          else 400 field match
//   weight a finite JSON number, |weight| <= 1000                                  else 400 field weight
//   id matches ^p-[0-9a-f]{8}$ (DELETE)                                           else 400 field id
//   the target is known (a readable crawl set names it, or it has an overlay)    else 404 not-found
// The spawn is runAriadne(pair, options, positionals) (ui/lib/ariadne.ts): an argv array of
// `--name=value` tokens, `--json`, then `--` and the id, with no shell. The answer carries only the
// envelope's code (and the rule id on success): never the CLI's message or stderr.
import { NextResponse } from "next/server";
import type { JobErrorCode } from "../../../../src/jobs.ts";
import { runAriadne } from "@/lib/ariadne";
import { MAX_BODY, isPriorityId, parseRmBody, parseSetBody, rmCall, setCall, type CliCall, type Problem } from "@/lib/priorities";
import { isKnownTarget } from "@/lib/targets";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const CODES: readonly JobErrorCode[] = ["stale-graph", "lock-held", "invalid-config", "not-found", "running", "cancelled", "crashed", "internal"];

function refuse(code: JobErrorCode, status: number, problem?: Problem) {
  return NextResponse.json({ ok: false, error: { code }, ...(problem ?? {}) }, { status, headers: NO_STORE });
}

const TOO_LARGE = Symbol("too large");

/**
 * The JSON body, read with a cap: a Content-Length over MAX_BODY is refused before anything is read, and
 * the stream itself is read only up to MAX_BODY bytes and cancelled past it (a chunked body has no
 * length). TOO_LARGE for either; undefined for text that is not UTF-8 JSON.
 */
async function readBody(req: Request): Promise<unknown> {
  const length = req.headers.get("content-length");
  if (length !== null && (!/^\d{1,12}$/.test(length.trim()) || Number(length) > MAX_BODY)) return TOO_LARGE;
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY) {
        await reader.cancel().catch(() => {});
        return TOO_LARGE;
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

function tooLarge() {
  return NextResponse.json({ ok: false, error: { code: "invalid-config" }, field: "body" }, { status: 413, headers: NO_STORE });
}

async function run(target: string, call: CliCall) {
  if (!isKnownTarget(target)) return refuse("not-found", 404);
  const env = await runAriadne<{ id?: unknown }>(call.pair, call.options, call.positionals);
  if (env.ok && isPriorityId(env.data?.id)) {
    return NextResponse.json({ ok: true, data: { id: env.data.id } }, { headers: NO_STORE });
  }
  const code: JobErrorCode = !env.ok && CODES.includes(env.error?.code as JobErrorCode) ? (env.error?.code as JobErrorCode) : "internal";
  const status = code === "not-found" ? 404 : code === "invalid-config" ? 400 : code === "lock-held" ? 409 : 502;
  return refuse(code, status);
}

export async function POST(req: Request) {
  const body = await readBody(req);
  if (body === TOO_LARGE) return tooLarge();
  const parsed = parseSetBody(body);
  if (!parsed.ok) return refuse("invalid-config", 400, parsed.problem);
  return run(parsed.value.target, setCall(parsed.value));
}

export async function DELETE(req: Request) {
  const body = await readBody(req);
  if (body === TOO_LARGE) return tooLarge();
  const parsed = parseRmBody(body);
  if (!parsed.ok) return refuse("invalid-config", 400, parsed.problem);
  return run(parsed.value.target, rmCall(parsed.value));
}
