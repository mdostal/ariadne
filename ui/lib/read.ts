import "server-only";
// The UI's only door to the read library (contract C11, src/read/index.ts, aliased @ariadne/read).
// Every server component and route imports the read library through this file and nowhere else;
// ui/scripts/check-trace.mjs and test/ui-read-bridge.test.ts enforce that. The `server-only` import
// above makes `next build` fail when a client component imports this file, so node-only code (node:fs
// reads of the runs root) can never reach a browser bundle.
//
// Roots come from the environment through src/paths.ts (ARIADNE_HOME, ARIADNE_RUNS and
// ARIADNE_CURVES_REPO, set by `ariadne ui` or the e2e, read at run time), never from a request:
// nothing here takes a root or a path. Each call reads the files again (loadScores keeps a scored
// result keyed by file content, src/read/scores.ts).
import * as readLibrary from "@ariadne/read";
import type { AvailableReadApi, CurvesSelection, LoadedScores, SnapshotSummary } from "@ariadne/read";

export {
  CorruptJobError,
  isJobId,
  isSnapshotId,
  isStateId,
  NotFoundError,
  type CurvesSelection,
  type JobStatus,
  type LoadedScores,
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

/** Every curves version (ARIADNE_HOME/curves and ARIADNE_CURVES_REPO), with which one is current (C11 listCurves). */
export function listCurves(): { name: string; current: boolean }[] {
  return readApi().listCurves();
}

/** A snapshot's scores, scored at read time under `curves` ('current' by default; C11 loadScores). */
export function loadScores(id: string, o?: { curves?: CurvesSelection }): LoadedScores {
  return readApi().loadScores(id, o);
}
