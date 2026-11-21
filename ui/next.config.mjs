// Ariadne UI: loopback-only, never deployed remotely (D8). Security headers are NOT set here: the one
// place they are defined is lib/security-headers.ts, applied by proxy.ts to every response, so there
// is no second headers() block that could drift from it.
import path from "node:path";
import { fileURLToPath } from "node:url";

// The repository root: the jobs route imports the read library (../src/read) through @ariadne/read,
// so tracing and Turbopack both start there. ui-read-lib-bridge proves and hardens this.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // A self-contained .next/standalone/ui/server.js that `ariadne ui` starts. Standalone output does
  // not include .next/static; scripts/copy-standalone-assets.mjs (postbuild) copies it beside server.js.
  output: "standalone",
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // SEC MIN-4: no image optimizer endpoint (/_next/image fetches and re-encodes on request).
  images: { unoptimized: true },
  // Next answers trailing-slash and `//` requests with its own 308 before proxy.ts runs, so those
  // responses carried none of the security headers (and an absolute-form request line echoed an
  // off-origin Location). With this set they reach the proxy, which answers them itself (D8).
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
