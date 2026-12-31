// POST /api/motion/picks: the offer page's save (motion-offer-page; AC2, AC3, AC4). The UI never writes a file
// (R15): the route spawns `ariadne motion picks --json -- <snapshot id>` with the body on stdin, and the CLI checks
// everything again and writes motion-picks.json and, for picks marked "my default", house-defaults.yaml. proxy.ts has
// already checked forwarding headers, Host, Origin, Sec-Fetch-Site and Content-Type, as for every write route (and
// the per-launch UI token will be checked there too, for this route with the others). Then, before any spawn:
//   a body of at most MAX_BODY bytes (readCappedJson: Content-Length first, then the stream)   else 413 field body
//   UTF-8 JSON in the body's shape (ui/lib/motion-picks.ts, src/motion/picks-body.ts)           else 400 field <name>
//                                                       (and list, pick, kind for one pick or rating)
// The CLI's answer becomes: 200 { ok, data: { written, date } }; 404 not-found (no such snapshot, no offer, no
// catalogue); 409 invalid-config with field motion-picks.json or house-defaults.yaml (an existing file its reader
// refuses is never replaced; reason "too-large" when the save would grow house-defaults.yaml past its size limits);
// 400 invalid-config (field <name> when it names one, and list "picks" | "ratings", pick <index> and kind <kind id>
// when it concerns one pick or rating: forwarded only when pick is an index into that list of the body sent and kind
// is that entry's kind, else none of the three); 500 internal. A partial save (the CLI
// wrote motion-picks.json, then house-defaults.yaml failed) answers 409 (invalid-config) or 500 (internal) with field
// house-defaults.yaml and written ["motion-picks.json"]: the page says what was saved and what was not. The answer
// carries the envelope's code, field, place, reason and written list only: never the CLI's message, stderr or a path.
import { NextResponse } from "next/server";
import { runAriadne } from "@/lib/ariadne";
import { readCappedJson, TOO_LARGE } from "@/lib/request-body";
import { MAX_BODY, parseMotionPicksBody, picksAnswer, picksCall, problemAnswer, type PicksSaved } from "@/lib/motion-picks";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  const body = await readCappedJson(req, MAX_BODY);
  if (body === TOO_LARGE) return NextResponse.json({ ok: false, error: { code: "invalid-config" }, field: "body" }, { status: 413, headers: NO_STORE });
  const parsed = parseMotionPicksBody(body);
  if (!parsed.ok) {
    const refused = problemAnswer(parsed.problem);
    return NextResponse.json(refused.body, { status: refused.status, headers: NO_STORE });
  }
  const call = picksCall(parsed.value);
  const env = await runAriadne<PicksSaved>(call.pair, call.options, call.positionals, { stdin: call.stdin });
  const answer = picksAnswer(env, parsed.value);
  return NextResponse.json(answer.body, { status: answer.status, headers: NO_STORE });
}
