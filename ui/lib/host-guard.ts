// The loopback names the UI answers to (grill H6, D8). Checked by proxy.ts on every method and every
// path, because GET serves screenshots: a DNS-rebinding page reaches the server under its own
// hostname, and only the Host header tells. There is no override (no ARIADNE_UI_HOST) in Epic 1.

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostnameOf(host: string): string {
  // Only a bare host[:port]: anything with userinfo, a path or a query is not a Host header.
  if (!/^[A-Za-z0-9.\-\[\]:]+$/.test(host)) return "";
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}

/** True for localhost, 127.0.0.1 and [::1], with or without a port. */
export function isLoopbackHost(host: string | null | undefined): boolean {
  return typeof host === "string" && LOOPBACK_HOSTNAMES.has(hostnameOf(host));
}

/** True when `origin` is an http(s) origin whose host is exactly `host` (the request's own origin). */
export function isSameOrigin(origin: string, host: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === "http:" || url.protocol === "https:") && url.host === host.toLowerCase() && url.origin === origin.toLowerCase();
  } catch {
    // "null" (sandboxed iframe, file://) and anything unparseable.
    return false;
  }
}
