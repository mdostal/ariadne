// Ariadne UI: loopback-only, never deployed remotely (D8). Security headers are NOT set here: the one
// place they are defined is lib/security-headers.ts, applied by proxy.ts to every response, so there
// is no second headers() block that could drift from it.
import path from "node:path";
import { fileURLToPath } from "node:url";

// The repository root: ui/lib/read.ts imports the read library (../src/read) through @ariadne/read,
// so tracing and Turbopack both start there. Turbopack bundles src/read into the server chunks; the
// standalone output then carries only what the server needs (src/paths.ts marks its env-built roots
// `turbopackIgnore`, so they are not traced). postbuild's scripts/check-trace.mjs proves the read
// library is in .next/standalone and node:sqlite is not (D8, packaging half).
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
  // Compile modules outside ui/ (../src/read, imported as .ts with no build step of its own).
  experimental: { externalDir: true },
  // SEC MIN-4: no image optimizer endpoint (/_next/image fetches and re-encodes on request).
  images: { unoptimized: true },
  // Next answers trailing-slash and `//` requests with its own 308 before proxy.ts runs, so those
  // responses carried none of the security headers (and an absolute-form request line echoed an
  // off-origin Location). With this set they reach the proxy, which answers them itself (D8).
  skipTrailingSlashRedirect: true,
  // Test data never ships: a dynamic read in the read library makes Turbopack match JSON files by
  // name pattern, and the known-failure files (ui/e2e/known-failures/<family>/<view>.<check>.json,
  // contract C8) matched it, so `check-trace.mjs` refused the build ("ui/e2e is in the standalone
  // output"). The check still guards ui/app, ui/lib, ui/scripts and the node:sqlite side of src/.
  outputFileTracingExcludes: { "*": ["e2e/**"] },
};

export default nextConfig;
