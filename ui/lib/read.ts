import "server-only";
// The UI's only door to the read library (contract C11, src/read/index.ts, aliased @ariadne/read).
// Every server component and route imports the read library through this file and nowhere else;
// ui/scripts/check-trace.mjs and test/ui-read-bridge.test.ts enforce that. The `server-only` import
// above makes `next build` fail when a client component imports this file, so node-only code (node:fs
// reads of the runs root) can never reach a browser bundle.
//
// Roots come from the environment through src/paths.ts (ARIADNE_HOME, ARIADNE_RUNS, set by
// `ariadne ui` or the e2e), never from a request: nothing here takes a root or a path. Nothing is
// cached: each call reads the files again.
import * as readLibrary from "@ariadne/read";
import type { AvailableReadApi, SnapshotSummary } from "@ariadne/read";

export {
  CorruptJobError,
  isJobId,
  isSnapshotId,
  isStateId,
  NotFoundError,
  type JobStatus,
  type SnapshotSummary,
} from "@ariadne/read";

/** The read-library version this facade was written against (READ_API_VERSION in src/read/index.ts). */
const EXPECTED_READ_API_VERSION = 1;

/**
 * Throws unless `lib` is the read library this facade was written against. It is given the whole
 * module namespace, so the bundle keeps the library's export table (READ_API_VERSION among it),
 * which is what ui/scripts/check-trace.mjs finds in the server chunks.
 */
function checkReadLibrary(lib: Readonly<Record<string, unknown>>): void {
  if (lib.READ_API_VERSION !== EXPECTED_READ_API_VERSION) {
    throw new Error(`ui/lib/read.ts expects read library version ${EXPECTED_READ_API_VERSION}, got ${String(lib.READ_API_VERSION)}`);
  }
}
checkReadLibrary(readLibrary);

/** The read API over the environment's roots (src/paths.ts). */
export function readApi(): AvailableReadApi {
  return readLibrary.createReadApi();
}

/** Every v2 snapshot under the runs root, newest first (C11 listSnapshots). */
export function listSnapshots(): SnapshotSummary[] {
  return readApi().listSnapshots();
}
