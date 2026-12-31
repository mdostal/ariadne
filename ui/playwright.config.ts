import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { acquireLock, LockError } from "../src/lock.ts";
import {
  BASE_URL, E2E_CURVES_REPO, E2E_HOME, E2E_PORT, E2E_ROOT, E2E_RUNS, E2E_SLOT, FRAMER_PORT, NO_REPO_CURVES_PORT, SERVER_LOG,
  SLOT_LOCK, STUB_BIN, STUB_LOG,
} from "./e2e/env";

// The e2e runs only on the production standalone build (never the dev server), with ARIADNE_BIN
// set to the absolute path of the stub CLI (PATH is not modified; SEC MOD-2) and ARIADNE_HOME /
// ARIADNE_RUNS in a fresh directory under $TMPDIR. Run it through scripts/env.sh:
//   scripts/env.sh npm --prefix ui run test:e2e
// It runs in slot 1 (ports 3301 to 3303). ARIADNE_E2E_SLOT=2 or 3 moves it to that slot's ports and
// root (e2e/env.ts), so runs in different slots, each in its own checkout, do not meet.

/** Set once this process holds the slot's lock, so loading this file again in the runner does not wait on itself. */
const HELD = Symbol.for("ariadne.e2e.slot-lock");

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Why the slot's lock could not be taken, for the waiting message: its holder, else what src/lock.ts said. */
function whyWaiting(e: LockError): string {
  try {
    const b = JSON.parse(fs.readFileSync(SLOT_LOCK, "utf8")) as { pid?: unknown; info?: unknown };
    if (Number.isInteger(b.pid)) return `held by pid ${String(b.pid)}${typeof b.info === "string" && b.info ? ` (${b.info})` : ""}`;
  } catch {
    // no lock file, or not a lock body: say so plainly (src/lock.ts's own text speaks of a crawl)
  }
  return `slot ${E2E_SLOT} is held (its lock file could not be read: ${e.name})`;
}

/**
 * Takes the slot's lock for the life of this process, waiting while another run holds it. Any
 * invocation of this config starts the web server on the slot's ports and deletes the slot's root,
 * so two of them in one slot can never run at once, whatever they run. The lock is src/lock.ts's:
 * the file records the holder's pid, and a lock whose holder is not running is taken over. It is
 * released when the runner exits; after a kill, the dead-holder rule frees it. Returns "held" when
 * this process took it in an earlier load of this file, else whether it had to wait.
 */
function takeSlotLock(): "held" | "taken" | "waited" {
  const g = globalThis as { [HELD]?: string };
  if (g[HELD] === SLOT_LOCK) return "held";
  fs.mkdirSync(path.dirname(SLOT_LOCK), { recursive: true });
  let waited = false;
  let told = 0;
  for (;;) {
    try {
      const release = acquireLock(SLOT_LOCK, `ui e2e slot ${E2E_SLOT}, ${path.resolve(__dirname)}`);
      g[HELD] = SLOT_LOCK;
      process.on("exit", release);
      if (waited) console.error(`e2e slot ${E2E_SLOT}: took ${SLOT_LOCK}`);
      return waited ? "waited" : "taken";
    } catch (e) {
      if (!(e instanceof LockError)) throw e;
      // Said again every minute, so a long wait shows in the log who is being waited for.
      if (Date.now() - told >= 60_000) {
        console.error(`e2e slot ${E2E_SLOT}: ${whyWaiting(e)}; waiting for ${SLOT_LOCK}`);
        told = Date.now();
      }
    }
    waited = true;
    sleepSync(1000);
  }
}

/** Run in a child process (binding is asynchronous, and this file must finish its checks before it returns). */
const PORT_PROBE = `
const net = require("node:net");
const taken = [];
(async () => {
  for (const port of process.argv.slice(1).map(Number)) {
    await new Promise((done) => {
      const s = net.createServer();
      s.once("error", () => { taken.push(port); done(); });
      s.listen(port, "127.0.0.1", () => s.close(() => done()));
    });
  }
  process.stdout.write(JSON.stringify(taken));
})();
`;

/** Which of the slot's three ports cannot be bound on 127.0.0.1 right now. */
function portsInUse(): number[] {
  const r = spawnSync(process.execPath, ["-e", PORT_PROBE, String(E2E_PORT), String(FRAMER_PORT), String(NO_REPO_CURVES_PORT)], {
    encoding: "utf8",
    timeout: 30_000,
  });
  if (r.status !== 0) throw new Error(`e2e slot ${E2E_SLOT}: the port check did not run (exit ${r.status ?? r.signal ?? r.error?.message}):\n${r.stderr}`);
  return JSON.parse(r.stdout) as number[];
}

/**
 * Fails the run when one of the slot's ports is taken (triage t-014): a server left over from another
 * run would otherwise be the one under test, or the suite's own second and third servers would fail
 * late. After a wait for the lock, the run that just ended gets a few seconds to close its ports.
 */
function requireFreePorts(afterWait: boolean): void {
  const names = new Map([[E2E_PORT, "E2E_PORT, the UI under test"], [FRAMER_PORT, "FRAMER_PORT"], [NO_REPO_CURVES_PORT, "NO_REPO_CURVES_PORT"]]);
  const deadline = Date.now() + (afterWait ? 5_000 : 0);
  let taken = portsInUse();
  while (taken.length > 0 && Date.now() < deadline) {
    sleepSync(500);
    taken = portsInUse();
  }
  if (taken.length === 0) return;
  const list = taken.map((p) => `port ${p} (${names.get(p)})`).join(" and ");
  throw new Error(
    `e2e slot ${E2E_SLOT}: ${list} already in use on 127.0.0.1. Stop what is listening there, or run in another slot (ARIADNE_E2E_SLOT=1, 2 or 3). Nothing was deleted and no test ran.`,
  );
}

// Once, in the runner (workers load this file too and must not do any of it): take the slot's lock,
// check its ports before the web server starts, then reset the slot's own root and no other. The
// ports are checked only when the lock is first taken: on a later load the suite's own server has them.
if (!process.env.TEST_WORKER_INDEX) {
  const lock = takeSlotLock();
  if (lock !== "held") requireFreePorts(lock === "waited");
  fs.rmSync(E2E_ROOT, { recursive: true, force: true });
  fs.mkdirSync(`${E2E_HOME}/jobs`, { recursive: true, mode: 0o700 });
  fs.mkdirSync(E2E_RUNS, { recursive: true, mode: 0o700 });
  fs.writeFileSync(STUB_LOG, "");
  fs.writeFileSync(SERVER_LOG, "");
}

export default defineConfig({
  testDir: "./e2e",
  // The manifest-driven folders run only through playwright.sandbox.config.ts, against a sandbox instance.
  testIgnore: ["mobile/**", "a11y-tree/**", "a11y-modes/**", "perf/**"],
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
      // The motion demo host the server starts reads configs/ and its frame assets from the repo (motion-offer-page).
      ARIADNE_REPO_ROOT: path.resolve(__dirname, ".."),
      NEXT_TELEMETRY_DISABLED: "1",
    },
  },
});
