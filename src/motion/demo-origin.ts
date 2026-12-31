// The demo host's origin and paths (story motion-offer-page, D8, D24), apart from src/motion/demo-host.ts so the
// UI's proxy and pages can read them without loading node:http: no imports, no I/O, nothing computed at load.
//
// src/motion/demo-host.ts starts the host inside the UI server process (ui/instrumentation.ts) and publishes its
// origin in process.env.ARIADNE_MOTION_DEMO_ORIGIN. The app's CSP gains `frame-src <that origin>` from it
// (ui/lib/security-headers.ts), and the offer page builds each demo frame's src from it and the paths below.

/** The environment variable the demo host publishes its origin in. */
export const DEMO_ORIGIN_ENV = 'ARIADNE_MOTION_DEMO_ORIGIN';

/** An origin the demo host can have: http, 127.0.0.1, a port and nothing else. */
const DEMO_ORIGIN_RE = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/;

/** True when `v` is http://127.0.0.1:<port> with a port from 1 to 65535. */
export function isDemoOrigin(v: unknown): v is string {
  const m = typeof v === 'string' ? v.match(DEMO_ORIGIN_RE) : null;
  return m !== null && Number(m[1]) <= 65535;
}

/** The running demo host's origin (http://127.0.0.1:<port>), or null when none is running in this process. */
export function demoHostOrigin(): string | null {
  const v = process.env[DEMO_ORIGIN_ENV];
  return isDemoOrigin(v) ? v : null;
}

/** The embed view of one public catalogue option: /public/<commit>/embed/<option id>[?motion=reduce]. */
export function demoEmbedPath(commit: string, optionId: string, opts: { reduce: boolean }): string {
  return `/public/${encodeURIComponent(commit)}/embed/${encodeURIComponent(optionId)}${opts.reduce ? '?motion=reduce' : ''}`;
}

/** The embed view of one private entry's demo page (served only while the judge's checkout is present). */
export function privateDemoPath(entryId: string): string {
  return `/private/embed/${encodeURIComponent(entryId)}`;
}
