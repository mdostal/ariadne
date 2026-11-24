// Reading a snapshot's derived sibling artifacts (C11): features.json and walkthroughs.json (C7).
//
// Like everything under src/read: no path to node:sqlite, every id is checked by its validator in
// validate.ts, and every file is read through openIn() (readTextIn), which refuses a symlink or a
// path outside the runs root (NotFoundError here). loadFeaturesIn takes a root, so it is not
// re-exported from src/read/index.ts; createReadApi() calls it with the root it was given. The same
// holds for loadWalkthroughsIn.
import { WALKTHROUGHS_VERSION, type WalkthroughsFile } from '../crawl/walkthrough.ts';
import { FEATURES_VERSION, type FeaturesFile } from '../measure/features.ts';
import { PathEscapeError } from '../paths.ts';
import { isFileIn, isSnapshotId, NotFoundError, readTextIn } from './validate.ts';

/** features.json has a featuresVersion this code does not read: `ariadne features <run-dir>` rewrites it. */
export class UnsupportedFeaturesError extends Error {}

/** walkthroughs.json has a walkthroughsVersion this code does not read (a newer Ariadne wrote it). */
export class UnsupportedWalkthroughsError extends Error {}

/** A short form of a caller's value for an error message. The value can be anything, so it is never converted. */
function shown(v: unknown): string {
  return typeof v === 'string' ? JSON.stringify(v.slice(0, 80)) : `(a ${v === null ? 'null' : typeof v})`;
}

/**
 * C11 loadFeatures for snapshot `id` under `runsRoot`: its features.json, or null when the snapshot
 * has none yet (features are derived after the crawl). Throws NotFoundError for a malformed id, an
 * unknown snapshot (no graph.json and no checkpoint.json), or a directory or file that is a symlink
 * or resolves outside the runs root; UnsupportedFeaturesError for another featuresVersion; the
 * parser's error for a corrupt file. Writes nothing. @internal src/read/index.ts only (takes a root).
 */
export function loadFeaturesIn(runsRoot: string, id: string): FeaturesFile | null {
  const text = readArtifactIn(runsRoot, id, 'features.json');
  if (text === null) return null;
  const file = JSON.parse(text) as FeaturesFile | null;
  if (file?.featuresVersion !== FEATURES_VERSION) {
    throw new UnsupportedFeaturesError(`Unsupported featuresVersion ${file?.featuresVersion} (expected ${FEATURES_VERSION}); re-derive with \`ariadne features\``);
  }
  return file;
}

/**
 * The text of sibling artifact `name` of snapshot `id`, or null when the snapshot has none. Throws
 * NotFoundError for a malformed id, an unknown snapshot (no graph.json and no checkpoint.json), or a
 * directory or file that is a symlink or resolves outside the runs root.
 */
function readArtifactIn(runsRoot: string, id: string, name: 'features.json' | 'walkthroughs.json'): string | null {
  const notFound = (): NotFoundError => new NotFoundError(`No snapshot ${shown(id)}`);
  if (!isSnapshotId(id)) throw notFound();
  try {
    const text = readTextIn(runsRoot, id, name);
    if (text === null && !isFileIn(runsRoot, id, 'graph.json') && !isFileIn(runsRoot, id, 'checkpoint.json')) throw notFound();
    return text;
  } catch (e) {
    if (e instanceof PathEscapeError) throw notFound();
    throw e;
  }
}

/**
 * C11 loadWalkthroughs for snapshot `id` under `runsRoot`: its walkthroughs.json, or null when it has
 * none (only flows-mode and --flows-first crawls write one). Throws NotFoundError as loadFeaturesIn
 * does, UnsupportedWalkthroughsError for another walkthroughsVersion or a file that is not a
 * WalkthroughsFile, and the parser's error for a corrupt file. Writes nothing. @internal
 * src/read/index.ts only (takes a root).
 */
export function loadWalkthroughsIn(runsRoot: string, id: string): WalkthroughsFile | null {
  const text = readArtifactIn(runsRoot, id, 'walkthroughs.json');
  if (text === null) return null;
  const file = JSON.parse(text) as WalkthroughsFile | null;
  if (file?.walkthroughsVersion !== WALKTHROUGHS_VERSION) {
    throw new UnsupportedWalkthroughsError(`Unsupported walkthroughsVersion ${String(file?.walkthroughsVersion)} (expected ${WALKTHROUGHS_VERSION})`);
  }
  if (!Array.isArray(file.walkthroughs) || typeof file.snapshotId !== 'string') {
    throw new UnsupportedWalkthroughsError(`walkthroughs.json of ${shown(id)} is not a WalkthroughsFile (snapshotId and walkthroughs[] are required)`);
  }
  return file;
}
