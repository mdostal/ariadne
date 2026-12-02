import { NextRequest, NextResponse } from "next/server";
import { isLoopbackHost, isSameOrigin } from "@/lib/host-guard";
import { applySecurityHeaders, buildCsp, newNonce } from "@/lib/security-headers";

// The UI's guard (D8, R15). It runs on EVERY request (matcher below), before any page or route
// handler and so before any `ariadne` spawn. It is an ordered list of independent checks; the first
// that fails answers the request. Epic 2's per-launch token check slots in after the Host check.
//
//   1. Forwarded present, or X-Forwarded-Host        -> 403 (SEC MIN-4: nothing proxies this UI)
//      other than the Host itself
//   2. Host not localhost / 127.0.0.1 / [::1]        -> 403 (all methods: GET serves screenshots; H6)
//   3. writes (not GET/HEAD): Origin missing or not  -> 403 (the app's own fetch() always sends it)
//      this origin, or Sec-Fetch-Site present and not same-origin
//   4. writes: Content-Type not application/json     -> 415 (also every Server Action POST; SEC MOD-3)
//
// Then one step that runs on every response, the proxy's own 403/415 included: applySecurityHeaders
// with a fresh nonce (SEC MAJ-1), forwarded to the app in the `x-nonce` request header and in the
// request's Content-Security-Policy header, from which Next nonces its own scripts.
// Each rejection writes one stderr line: time, method, path, Host, Origin, reason. Never the body (SEC MIN-3).

const SAFE_METHODS = new Set(["GET", "HEAD"]);

interface Rejection {
  status: 403 | 415;
  reason: string;
}

function check(req: NextRequest): Rejection | null {
  const host = req.headers.get("host") ?? "";
  // Next's own server sets X-Forwarded-Host to the Host (when the request has none) before the proxy
  // runs, so a client-sent X-Forwarded-Host shows only when it differs from Host. One equal to the
  // Host says nothing the Host check below does not already decide.
  const forwardedHost = req.headers.get("x-forwarded-host");
  if (req.headers.has("forwarded") || (forwardedHost !== null && forwardedHost !== host)) {
    return { status: 403, reason: "forwarding header rejected" };
  }
  if (!isLoopbackHost(host)) {
    return { status: 403, reason: "non-loopback Host rejected" };
  }
  if (SAFE_METHODS.has(req.method)) return null;
  const origin = req.headers.get("origin");
  if (origin === null) {
    return { status: 403, reason: "write without Origin rejected" };
  }
  if (!isSameOrigin(origin, host)) {
    return { status: 403, reason: "cross-origin request rejected" };
  }
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite !== null && fetchSite !== "same-origin") {
    return { status: 403, reason: "Sec-Fetch-Site not same-origin" };
  }
  const mediaType = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (mediaType !== "application/json") {
    return { status: 415, reason: "Content-Type must be application/json" };
  }
  return null;
}

/** A header value for the log line: quoted, control characters escaped, bounded. */
function logValue(v: string | null): string {
  return v === null ? "-" : JSON.stringify(v.slice(0, 200));
}

function logRejection(req: NextRequest, r: Rejection): void {
  const line = [
    new Date().toISOString(),
    "ariadne-ui rejected",
    `status=${r.status}`,
    `method=${logValue(req.method)}`,
    `path=${logValue(req.nextUrl.pathname)}`,
    `host=${logValue(req.headers.get("host"))}`,
    `origin=${logValue(req.headers.get("origin"))}`,
    `reason=${logValue(r.reason)}`,
  ].join(" ");
  process.stderr.write(`${line}\n`);
}

function rejectionResponse(req: NextRequest, r: Rejection): NextResponse {
  const wantsHtml = SAFE_METHODS.has(req.method) && (req.headers.get("accept") ?? "").includes("text/html");
  if (wantsHtml) {
    // The designed plain page: one sentence and a link home. No script, no style.
    const html =
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Not allowed · Ariadne</title></head>' +
      "<body><main><h1>Not allowed</h1><p>Ariadne only answers on localhost (127.0.0.1). " +
      '<a href="/">Back to Crawl sets</a></p></main></body></html>';
    return new NextResponse(html, { status: r.status, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
  return NextResponse.json({ error: r.reason }, { status: r.status });
}

export function proxy(req: NextRequest) {
  const nonce = newNonce();
  const rejection = check(req);
  if (rejection) {
    logRejection(req, rejection);
    const res = rejectionResponse(req, rejection);
    res.headers.set("Cache-Control", "no-store");
    applySecurityHeaders(res.headers, nonce);
    return res;
  }
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", buildCsp(nonce));
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  applySecurityHeaders(res.headers, nonce);
  return res;
}

export const config = {
  matcher: "/:path*",
};
