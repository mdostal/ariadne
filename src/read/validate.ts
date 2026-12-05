// The one validation and confinement mechanism of the read library (SEC MOD-4).
//
// Every value a caller passes to a ReadApi function (an id, a name, a path) is checked by the
// validator for its kind, and every file path is built with resolveIn(), never with a bare join.
// A story that adds a loader adds its validator here (set id, job id, curves name), never inline.
//
// Files are read through one descriptor: openIn() opens the file, then checks that what it opened is
// the file at exactly that place under the root, reached through no symlink. A link swapped in
// between the path check and the open is refused, because the check is made on the descriptor.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, readSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { confine, isSlug, PathEscapeError } from '../paths.ts';

/** Refusal of a ReadApi call: the id is malformed, unknown, or resolves outside its root. `code` is the JobErrorCode. */
export class NotFoundError extends Error {
  readonly code = 'not-found';
}

/**
 * The snapshot exists but has no scores.json: it was never measured (ui-crawl-sets-list). Thrown by
 * loadScores only when the file is truly absent, never for an id, a directory or a graph.json that is
 * refused (those stay a plain NotFoundError), so a caller may show "not measured" on this type alone.
 */
export class NoScoresError extends NotFoundError {}

const SNAPSHOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;
const STATE_ID_RE = /^[0-9a-f]{16}$/;
/** A job id (C9): `${UTC stamp}-${rand4}`, e.g. 20261120T000000Z-ab12. src/jobs.ts re-exports it. */
export const JOB_ID_RE = /^\d{8}T\d{6}Z-[a-z0-9]{4}$/;
/** A curves version name (C3): 'scoring-curves@N', optionally with a lower-case suffix ('scoring-curves@0-test'). */
export const CURVES_NAME_RE = /^scoring-curves@(\d+)(-[a-z0-9]+)?$/;
const SCREENSHOT_PATH_RE = /^screens\/[A-Za-z0-9][A-Za-z0-9._-]{0,200}\.(webp|png)$/;

/**
 * A crawl set id (`${target}-${role}-set-${UTC stamp}`, SET_ID_RE). Declared once, in the crawl set's
 * pure type module, and re-exported here so every validator a ReadApi function uses lives in this file.
 */
export { isSetId } from '../crawl/crawl-set-types.ts';

/** A snapshot id is the name of its run directory: it starts with an alphanumeric character and never contains '..'. */
export function isSnapshotId(v: unknown): v is string {
  return typeof v === 'string' && SNAPSHOT_ID_RE.test(v) && !v.includes('..');
}

/** A state id is a signature: 16 lower-case hex characters (src/signature.ts). */
export function isStateId(v: unknown): v is string {
  return typeof v === 'string' && STATE_ID_RE.test(v);
}

/** A target name, by the one slug rule (SLUG_RE in src/paths.ts). */
export function isTargetSlug(v: unknown): v is string {
  return isSlug(v);
}

/** A declared flow id (C4 FLOW_ID_RE, at most FLOW_ID_MAX characters): config flows and accepted suggestions ('sugg-…'). */
const DECLARED_FLOW_ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DECLARED_FLOW_ID_MAX = 64;
/** An auto flow id: 'auto:' and the state id it reaches (src/measure/flows.ts). */
const AUTO_FLOW_ID_RE = /^auto:[0-9a-f]{16}$/;

/**
 * A flow id in either form (ui-flows): a declared slug (FLOW_ID_RE in src/measure/config.ts, which
 * config validation enforces; kept in step by test/read-flows.test.ts) or `auto:<state id>`. Nothing
 * else, so a flow id from a URL can never hold a separator, '..' or markup.
 */
export function isFlowId(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (v.startsWith('auto:')) return AUTO_FLOW_ID_RE.test(v);
  return v.length <= DECLARED_FLOW_ID_MAX && DECLARED_FLOW_ID_RE.test(v);
}

/** A suggestion id (C6): the first 16 hex of a sha256 (src/measure/suggest.ts). flows-accept-cli. */
const SUGGESTION_ID_RE = /^[0-9a-f]{16}$/;

/** A suggestion id, by SUGGESTION_ID_RE: 16 lower-case hex characters, so never a path (flows-accept-cli). */
export function isSuggestionId(v: unknown): v is string {
  return typeof v === 'string' && SUGGESTION_ID_RE.test(v);
}

/** A job id, by JOB_ID_RE (SEC MOD-4). */
export function isJobId(v: unknown): v is string {
  return typeof v === 'string' && JOB_ID_RE.test(v);
}

/** A curves version name, by CURVES_NAME_RE (SEC MOD-4). src/measure/curves-store.ts re-exports it. */
export function isCurvesName(v: unknown): v is string {
  return typeof v === 'string' && CURVES_NAME_RE.test(v);
}

/** A stored State.screenshot.path: one file directly in screens/, in a format the crawler writes (webp or png). */
export function isScreenshotPath(v: unknown): v is string {
  return typeof v === 'string' && SCREENSHOT_PATH_RE.test(v);
}

/** The absolute path of `parts` joined under `root`; throws PathEscapeError when it resolves (symlinks followed) outside `root`. */
export function resolveIn(root: string, ...parts: string[]): string {
  return confine(root, join(resolve(root), ...parts));
}

/**
 * Throws PathEscapeError unless the open descriptor `fd` is the file at exactly `parts` under
 * `root`, with no symlink below `root` on the way to it. Two checks, both on what was opened:
 * - everywhere: the path, as it is now, has no symlink in it and names the same file (device and
 *   inode) as the descriptor;
 * - where /proc exists (Linux): the path the kernel reports for the descriptor is that path.
 * `root` itself is trusted and may be reached through symlinks.
 */
export function assertOpenedIn(fd: number, root: string, ...parts: string[]): void {
  const refuse = (why: string): PathEscapeError => new PathEscapeError(`${join(...parts)} under ${resolve(root)}: ${why}`);
  let expected: string;
  let same: boolean;
  try {
    expected = join(realpathSync(resolve(root)), ...parts);
    if (realpathSync(expected) !== expected) throw refuse('reached through a symlink');
    const onDisk = statSync(expected);
    const opened = fstatSync(fd);
    same = onDisk.dev === opened.dev && onDisk.ino === opened.ino;
  } catch (e) {
    throw e instanceof PathEscapeError ? e : refuse((e as Error).message);
  }
  if (!same) throw refuse('is not the file that was opened');
  let kernelPath: string | null = null;
  try {
    kernelPath = readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    // No /proc on this platform: the first check stands alone.
  }
  if (kernelPath !== null && kernelPath !== expected) throw refuse('is not the file that was opened');
}

// O_NOFOLLOW: a symlink as the last component is refused. O_NONBLOCK: opening a FIFO does not hang.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * Opens the regular file at `parts` under `root` for reading and returns its descriptor (the caller
 * closes it), or null when there is no such file. Throws PathEscapeError when the path resolves
 * outside `root` or is reached through a symlink below `root` (assertOpenedIn).
 */
export function openIn(root: string, ...parts: string[]): number | null {
  const path = resolveIn(root, ...parts);
  let fd: number;
  try {
    fd = openSync(path, OPEN_FLAGS);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ELOOP') throw new PathEscapeError(`${path} is a symlink`);
    return null;
  }
  let isFile = false;
  try {
    isFile = fstatSync(fd).isFile();
    if (isFile) assertOpenedIn(fd, root, ...parts);
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  if (!isFile) {
    closeSync(fd);
    return null;
  }
  return fd;
}

/**
 * Why openIn() gave null for `parts` under `root` although something is there (a directory, a FIFO, a
 * file that cannot be opened), or null when nothing is. For a reader that must not call such a file missing.
 */
export function whyUnopenedIn(root: string, ...parts: string[]): string | null {
  try {
    const found = lstatSync(resolveIn(root, ...parts));
    if (found.isDirectory()) return 'it is a directory';
    if (found.isFIFO()) return 'it is a FIFO';
    return found.isFile() ? 'it cannot be opened (check its permissions)' : 'it is not a regular file';
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return code === 'ENOENT' ? null : `it cannot be inspected (${code ?? 'unknown error'})`;
  }
}

/** The bytes of the regular file at `parts` under `root`, read through openIn(); null when there is no such file. */
export function readBytesIn(root: string, ...parts: string[]): Buffer | null {
  const fd = openIn(root, ...parts);
  if (fd === null) return null;
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * At most the first `max` bytes of the regular file at `parts` under `root`, read through openIn();
 * null when there is no such file. For a cheap look at a large file's leading key (checkpoint.json).
 */
export function readPrefixIn(root: string, max: number, ...parts: string[]): Buffer | null {
  const fd = openIn(root, ...parts);
  if (fd === null) return null;
  try {
    const buf = Buffer.alloc(max);
    let n = 0;
    while (n < max) {
      const got = readSync(fd, buf, n, max - n, null);
      if (got === 0) break;
      n += got;
    }
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

/** How much of a checkpoint.json is read to learn whether it is a CheckpointV2 (src/read/sets.ts, src/read/queue.ts). */
export const CHECKPOINT_HEAD_BYTES = 64;
const CHECKPOINT_V2_HEAD_RE = /^\s*\{\s*"checkpointVersion"\s*:\s*2\s*[,}]/;

/**
 * Whether the first CHECKPOINT_HEAD_BYTES of a checkpoint.json open with `"checkpointVersion": 2` as
 * the first key, the order C9 declares CheckpointV2 in and its writer keeps. The crawler's v1
 * checkpoint (the whole graph, no version) never matches, so it is never read past its head.
 */
export function isCheckpointV2Head(head: Uint8Array): boolean {
  return CHECKPOINT_V2_HEAD_RE.test(Buffer.from(head).toString('utf8'));
}

/** The text of the regular file at `parts` under `root`, read through openIn(); null when there is no such file. */
export function readTextIn(root: string, ...parts: string[]): string | null {
  return readBytesIn(root, ...parts)?.toString('utf8') ?? null;
}

/** Whether `parts` under `root` is a regular file, by the same rule as openIn(). */
export function isFileIn(root: string, ...parts: string[]): boolean {
  const fd = openIn(root, ...parts);
  if (fd === null) return false;
  closeSync(fd);
  return true;
}
