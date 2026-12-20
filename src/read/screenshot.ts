// Screenshot bytes for the UI's screenshot route (ui-state-detail). A path-taking helper for the
// read library's own use: createReadApi().loadScreenshot() calls it with the path screenshotPath()
// returned, and it is never re-exported from src/read/index.ts.
//
// The path is not opened by name. It is turned back into its parts under the runs root and opened
// through openIn(), so the file is opened with O_NOFOLLOW (and O_NONBLOCK: a FIFO never hangs) and
// the descriptor is checked to be that regular file under the root (assertOpenedIn), whatever changed
// on disk since screenshotPath() looked. The size is read from that same descriptor, and a file above
// MAX_SCREENSHOT_BYTES is refused before any byte is read.
//
// perf-screenshot-route (t-038) adds the per-snapshot lookup screenshotPath() starts from: each state's
// stored screenshot path, from one parse of the snapshot's graph file, kept while that file's stamp
// (fstat on the descriptor openIn() returned; src/read/scores.ts) is unchanged and settled. Only the
// stored strings are kept, never a resolved path, a descriptor or image bytes, so every request still
// runs isScreenshotPath, isFileIn and the descriptor-checked read below.
import { closeSync, fstatSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { PathEscapeError } from '../paths.ts';
import { parseCheckpointGraph, parseGraphJson } from './graph-json.ts';
import { LruCache, openFileIn, settled, type OpenedFile } from './scores.ts';
import { isSnapshotId, NotFoundError, openIn } from './validate.ts';

/** What the screenshot route serves: the image bytes and their media type. */
export interface ScreenshotFile {
  bytes: Buffer;
  contentType: 'image/webp' | 'image/png';
}

/**
 * The largest screenshot served: 64 MiB. The crawler's own images stay far below it (a lossless WebP
 * is at most 16383 px high; taller pages are PNGs clipped to screenshots.maxHeightPx), so a bigger
 * file is not one the crawler wrote, and reading it whole into memory per request is refused.
 */
export const MAX_SCREENSHOT_BYTES = 64 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The image type the bytes start with: a PNG signature, or a RIFF container of type WEBP. */
function sniff(b: Buffer): 'webp' | 'png' | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/**
 * The screenshot at `absPath` (a path screenshotPath() returned, so already under `root`), read
 * through the descriptor-verified reader; null when the path is not below `root`, the file is gone,
 * a symlink or not a regular file, it is larger than `maxBytes`, or its bytes are not the image type
 * its extension names.
 */
export function readScreenshotIn(root: string, absPath: string, maxBytes = MAX_SCREENSHOT_BYTES): ScreenshotFile | null {
  const rel = relative(root, absPath);
  if (rel === '' || isAbsolute(rel)) return null;
  const parts = rel.split(sep);
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return null;
  const ext = rel.endsWith('.webp') ? 'webp' : rel.endsWith('.png') ? 'png' : null;
  if (!ext) return null;
  let fd: number | null;
  try {
    fd = openIn(root, ...parts);
  } catch {
    return null;
  }
  if (fd === null) return null;
  let bytes: Buffer;
  try {
    if (fstatSync(fd).size > maxBytes) return null;
    bytes = readFileSync(fd);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
  // The file may have grown between the fstat and the read.
  if (bytes.length > maxBytes || sniff(bytes) !== ext) return null;
  return { bytes, contentType: ext === 'png' ? 'image/png' : 'image/webp' };
}

// ---------- t-038: the stored screenshot paths of a snapshot, one graph parse per graph file ----------

/**
 * Graph files parsed by the screenshot lookup since the process started. A view's thumbnails cause one
 * parse per distinct snapshot. @internal Exported for tests and the perf budget spec
 * (ui/e2e/perf/screenshot-budget.spec.ts); never re-exported from src/read/index.ts.
 */
export const screenshotGraphParses = { count: 0 };

/** How many snapshots' lookups are kept (a compare view shows a set's members; a flayr set has a few). */
export const SCREENSHOT_LOOKUP_MAX = 32;

/** One snapshot's lookup: the graph file it was parsed from, that file's stamp, and each state's stored path. */
interface ShotLookup {
  source: string;
  trusted: boolean;
  /** State id -> the stored screenshot.path as graph.json has it (not trusted: unknown), undefined for none. First state of an id wins. */
  paths: ReadonlyMap<string, unknown>;
}

/** Kept lookups by runs root and snapshot id. Bounded. @internal Exported for tests. */
export const screenshotLookups = new LruCache<string, ShotLookup>(SCREENSHOT_LOOKUP_MAX);

function lookupFrom(kind: 'graph' | 'checkpoint', f: OpenedFile): Map<string, unknown> {
  const text = f.bytes().toString('utf8');
  screenshotGraphParses.count += 1;
  const g = kind === 'graph' ? parseGraphJson(text) : parseCheckpointGraph(text);
  const paths = new Map<string, unknown>();
  for (const s of g.states) {
    const id: unknown = (s as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && !paths.has(id)) paths.set(id, (s as { screenshot?: { path?: unknown } | null }).screenshot?.path);
  }
  return paths;
}

/**
 * Each state's stored screenshot path in snapshot `snapshotId` under `root`, by state id, from its graph
 * as readRun reads it (graph.json when there is one, else checkpoint.json's graph). The graph file is
 * parsed once per stamp: while graph.json (or checkpoint.json) keeps the stamp it had, read with fstat on
 * the descriptor openIn() returned, the kept lookup is returned without reading the file. Throws
 * NotFoundError for an id that is malformed or unknown, or whose directory or graph file is a symlink or
 * resolves outside the runs root, and the reader's error for another schemaVersion or a corrupt file.
 * The values are untrusted stored strings: the caller validates every one. @internal src/read/index.ts only.
 */
export function screenshotPathsIn(root: string, snapshotId: string): ReadonlyMap<string, unknown> {
  // The id can be anything a caller passed, so it is never converted (the shown() rule of index.ts).
  const notFound = (): NotFoundError => new NotFoundError(`No snapshot ${typeof snapshotId === 'string' ? JSON.stringify(snapshotId.slice(0, 80)) : `(a ${snapshotId === null ? 'null' : typeof snapshotId})`}`);
  if (!isSnapshotId(snapshotId)) throw notFound();
  const open = (name: string): OpenedFile | null => {
    try {
      return openFileIn(root, snapshotId, name);
    } catch (e) {
      if (e instanceof PathEscapeError) throw notFound();
      throw e;
    }
  };
  const where = JSON.stringify([root, snapshotId]);
  let kind: 'graph' | 'checkpoint' = 'graph';
  let f = open('graph.json');
  if (f === null) {
    kind = 'checkpoint';
    f = open('checkpoint.json');
  }
  if (f === null) throw notFound();
  try {
    const source = `${kind}:${f.stamp.key}`;
    const kept = screenshotLookups.get(where);
    if (kept !== undefined && kept.trusted && kept.source === source) return kept.paths;
    const paths = lookupFrom(kind, f);
    screenshotLookups.set(where, { source, trusted: settled(f.stamp, f.openedAtNs), paths });
    return paths;
  } finally {
    f.close();
  }
}
