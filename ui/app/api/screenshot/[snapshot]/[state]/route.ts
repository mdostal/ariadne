// GET /api/screenshot/<snapshot>/<state> -> the state's full-page screenshot (ui-state-detail).
//
// proxy.ts has already checked Host (every method; a non-loopback Host is a 403) and puts the full
// header set on this response, the 404 included: the per-request CSP, Cross-Origin-Resource-Policy
// same-origin (another origin cannot embed a screenshot), X-Frame-Options, nosniff and no
// Access-Control-* header (SEC MAJ-1). This route adds no header policy of its own beyond the image
// type, nosniff (again, so it never depends on ordering) and Cache-Control.
//
// Traversal (grill H6): both ids are checked here (isSnapshotId, isStateId) and again by the read
// library, which is the only path resolver: loadScreenshot resolves the file with screenshotPath()
// and reads it through openIn (O_NOFOLLOW, descriptor checked). Nothing comes from the query string.
// Any failure, of any kind, is the same plain 404: never a 500, never a path or an error message.
import { isSnapshotId, isStateId, loadScreenshot, type ScreenshotFile } from "@/lib/read";

export const dynamic = "force-dynamic";

const CACHE = "private, no-store";

function notFound(): Response {
  return new Response("Not found\n", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": CACHE, "X-Content-Type-Options": "nosniff" },
  });
}

export async function GET(_req: Request, ctx: { params: Promise<{ snapshot: string; state: string }> }): Promise<Response> {
  let file: ScreenshotFile;
  try {
    const { snapshot, state } = await ctx.params;
    if (!isSnapshotId(snapshot) || !isStateId(state)) return notFound();
    file = loadScreenshot(snapshot, state);
  } catch {
    return notFound();
  }
  // A view over the bytes read, not a copy. The read library refuses a file above 64 MiB
  // (MAX_SCREENSHOT_BYTES, checked with fstat on the opened descriptor), so memory per request is bounded.
  const body = new Uint8Array(file.bytes.buffer as ArrayBuffer, file.bytes.byteOffset, file.bytes.byteLength);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": file.contentType,
      "Content-Length": String(file.bytes.length),
      "Cache-Control": CACHE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
