// Paths and ports shared by playwright.config.ts and the specs. One slot number sets all of them, so
// up to three runs of the suite fit on the host at once (one per slot, each in its own checkout).
// Everything the e2e writes lives under $TMPDIR (scripts/env.sh puts it under the host root, /pantheon on dragon), in one
// directory per slot, so the web server and every worker agree on it.
import os from "node:os";
import path from "node:path";
import { hostRoot } from "../../src/host-root.mjs";

/**
 * The slot: ARIADNE_E2E_SLOT, 1 when it is not set. Only 1, 2 and 3 exist: a slot takes three ports
 * of 3301 to 3309, and 3310 to 3399 belong to the sandbox instances.
 */
function readSlot(): 1 | 2 | 3 {
  const raw = process.env.ARIADNE_E2E_SLOT;
  if (raw === undefined) return 1;
  if (raw !== "1" && raw !== "2" && raw !== "3") {
    throw new Error(`ARIADNE_E2E_SLOT must be 1, 2 or 3 (got ${JSON.stringify(raw)}); leave it unset for slot 1`);
  }
  return Number(raw) as 1 | 2 | 3;
}

export const E2E_SLOT = readSlot();
/** Slot k's first port: 3301, 3304 or 3307. */
const FIRST_PORT = 3301 + 3 * (E2E_SLOT - 1);

/** The UI under test (production standalone build). In 3301-3309, away from `ariadne ui`'s 3200. */
export const E2E_PORT = FIRST_PORT;
/** The second local origin that tries to frame the UI (headers.spec.ts). */
export const FRAMER_PORT = FIRST_PORT + 1;
export const BASE_URL = `http://127.0.0.1:${E2E_PORT}`;
/** A second standalone server started by scores-curves.spec.ts without ARIADNE_CURVES_REPO (fail closed). */
export const NO_REPO_CURVES_PORT = FIRST_PORT + 2;
/** The repo curves source the main e2e server gets (ARIADNE_CURVES_REPO): the test curves file only. */
export const E2E_CURVES_REPO = path.resolve(__dirname, "..", "..", "test", "fixtures", "curves");

/** The slot's own root: `ariadne-ui-e2e` for slot 1 (as before slots existed), `ariadne-ui-e2e-<k>` for slot k. */
export const E2E_ROOT = path.join(os.tmpdir(), E2E_SLOT === 1 ? "ariadne-ui-e2e" : `ariadne-ui-e2e-${E2E_SLOT}`);
export const E2E_HOME = path.join(E2E_ROOT, "home");
export const E2E_RUNS = path.join(E2E_ROOT, "runs");
/** What ui/e2e/fixtures/make-runs.ts printed (the fixture snapshot id and state count), written by global-setup.ts. */
export const RUNS_SUMMARY = path.join(E2E_ROOT, "make-runs.json");
export const STUB_LOG = path.join(E2E_ROOT, "stub.log");
export const SERVER_LOG = path.join(E2E_ROOT, "server.log");
export const STUB_BIN = path.resolve(__dirname, "fixtures", "bin", "ariadne");

/**
 * The slot's lock, taken by playwright.config.ts for the whole run. It is one fixed place for the
 * host, not under $TMPDIR: lanes have different temp directories and share the ports.
 */
export const SLOT_LOCK = `${hostRoot()}/scratch/ariadne/ui-quality/slots/slot-${E2E_SLOT}.lock`;
