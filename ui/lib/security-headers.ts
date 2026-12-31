// SEC MAJ-1: the one place the UI's Content-Security-Policy and isolation headers are defined.
// proxy.ts applies them to EVERY response, including its own 403 and 415 and Next's 404. A later
// story that needs to loosen anything changes it here only, with the reason in docs/decisions.md D8.
//
// - script-src carries a fresh per-request nonce; never 'unsafe-inline' or 'unsafe-eval'. Next reads
//   the nonce from the request's Content-Security-Policy header and puts it on its own inline
//   scripts, so every page renders dynamically.
// - frame-ancestors 'none' + X-Frame-Options DENY: the UI cannot be framed, which is the write
//   guard's only bypass (a click inside a framed copy passes the Origin, Host and JSON checks).
// - Cross-Origin-Resource-Policy same-origin: another origin cannot embed screenshots or JSON.
// - worker-src 'self' (ui-graph-view, D8): the App graph's elkjs layout runs in a Web Worker. Next
//   (Turbopack) starts it from a same-origin chunk URL (/_next/static/chunks/turbopack-worker-*.js,
//   config in the URL fragment), which then importScripts() same-origin chunks under the worker
//   response's own copy of this policy. No blob: or data: worker is created, so the story's allowance
//   of `worker-src 'self' blob:` is narrowed to 'self'. Workers would fall back to script-src 'self'
//   anyway; the explicit directive keeps them same-origin even if script-src ever gains a source.
// - frame-src (motion-offer-page, D8): the offer page frames the motion demo host, a second listener inside this
//   server process on its own loopback origin (src/motion/demo-host.ts, started by instrumentation.ts). frame-src is
//   exactly that origin (http://127.0.0.1:<demo port>, read per request from ARIADNE_MOTION_DEMO_ORIGIN), or 'none'
//   when no demo host runs. Public option frames are sandboxed allow-scripts only, so their documents have an opaque
//   origin; private entry frames are allow-scripts allow-same-origin and run with the demo host's own origin, never
//   this app's (src/motion/demo-origin.ts). Neither can reach this app. frame-ancestors 'none' and X-Frame-Options DENY
//   still keep the app itself unframeable.
// - No Access-Control-Allow-* header is ever sent.

import { demoHostOrigin } from "../../src/motion/demo-origin.ts";

/** A fresh nonce: 16 random bytes, base64. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function buildCsp(nonce: string): string {
  const demo = demoHostOrigin();
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    `frame-src ${demo ?? "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const STATIC_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/** Sets the CSP (with `nonce`) and the constant headers on `headers`, and removes any CORS header. */
export function applySecurityHeaders(headers: Headers, nonce: string): void {
  headers.set("Content-Security-Policy", buildCsp(nonce));
  for (const [k, v] of Object.entries(STATIC_SECURITY_HEADERS)) headers.set(k, v);
  for (const k of [...headers.keys()]) {
    if (k.toLowerCase().startsWith("access-control-allow-")) headers.delete(k);
  }
}
