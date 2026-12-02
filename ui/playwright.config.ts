import fs from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, E2E_CURVES_REPO, E2E_HOME, E2E_PORT, E2E_ROOT, E2E_RUNS, SERVER_LOG, STUB_BIN, STUB_LOG } from "./e2e/env";

// The e2e runs only on the production standalone build (never the dev server), with ARIADNE_BIN
// set to the absolute path of the stub CLI (PATH is not modified; SEC MOD-2) and ARIADNE_HOME /
// ARIADNE_RUNS in a fresh directory under $TMPDIR. Run it through scripts/env.sh:
//   scripts/env.sh npm --prefix ui run test:e2e
// Reset once, in the runner (workers load this file too and must not wipe it).
if (!process.env.TEST_WORKER_INDEX) {
  fs.rmSync(E2E_ROOT, { recursive: true, force: true });
  fs.mkdirSync(`${E2E_HOME}/jobs`, { recursive: true, mode: 0o700 });
  fs.mkdirSync(E2E_RUNS, { recursive: true, mode: 0o700 });
  fs.writeFileSync(STUB_LOG, "");
  fs.writeFileSync(SERVER_LOG, "");
}

export default defineConfig({
  testDir: "./e2e",
  // Wipes and regenerates E2E_RUNS (the fixture crawl and the synthetic xss-fixture snapshot).
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "line",
  outputDir: "test-results",
  use: {
    baseURL: BASE_URL,
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // npm ci (never npm install; SEC MOD-8), then the production build, then the standalone server.
    // Its stderr goes to SERVER_LOG, where guards.spec.ts reads the proxy's rejection lines.
    command: `npm ci --prefer-offline --no-audit --no-fund && npm run build && npm run start:standalone 2>> "${SERVER_LOG}"`,
    url: `${BASE_URL}/`,
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      PORT: String(E2E_PORT),
      ARIADNE_HOME: E2E_HOME,
      ARIADNE_RUNS: E2E_RUNS,
      // The repo curves source, read by the server at run time (D7 part 2): the test curves file only.
      ARIADNE_CURVES_REPO: E2E_CURVES_REPO,
      ARIADNE_BIN: STUB_BIN,
      ARIADNE_STUB_LOG: STUB_LOG,
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
