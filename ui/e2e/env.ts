// Paths and ports shared by playwright.config.ts and the specs. Everything the e2e writes lives
// under $TMPDIR (scripts/env.sh puts it under /pantheon), in one fixed directory, so the web server
// and every worker agree on it.
import os from "node:os";
import path from "node:path";

/** The UI under test (production standalone build). Fixed, in 3300-3399, away from `ariadne ui`'s 3200. */
export const E2E_PORT = 3301;
/** The second local origin that tries to frame the UI (headers.spec.ts). */
export const FRAMER_PORT = 3302;
export const BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

export const E2E_ROOT = path.join(os.tmpdir(), "ariadne-ui-e2e");
export const E2E_HOME = path.join(E2E_ROOT, "home");
export const E2E_RUNS = path.join(E2E_ROOT, "runs");
/** What ui/e2e/fixtures/make-runs.ts printed (the fixture snapshot id and state count), written by global-setup.ts. */
export const RUNS_SUMMARY = path.join(E2E_ROOT, "make-runs.json");
export const STUB_LOG = path.join(E2E_ROOT, "stub.log");
export const SERVER_LOG = path.join(E2E_ROOT, "server.log");
export const STUB_BIN = path.resolve(__dirname, "fixtures", "bin", "ariadne");
