// The jobs registry, read side (C9/C11): loadJob and listJobs over ARIADNE_HOME/jobs/*.json, and
// (ui-crawl-progress) loadQueue over ARIADNE_HOME/queue/*.json and loadProgress over one member's
// checkpoint.json. JSON only, no node:sqlite. Every id is checked with its validator (SEC MOD-4) and
// every file is read through openIn() (readTextIn, readPrefixIn, or a descriptor it opened), which confines it to
// its root and refuses symlinks below it: a status or queue file, a jobs or queue directory, a run
// directory or a checkpoint.json that is a symlink is skipped (listJobs, loadQueue) or null (loadJob,
// loadProgress). Nothing here writes: crash marking stays with the CLI and the worker.
import { closeSync, fstatSync, readdirSync, readSync } from 'node:fs';
import type { QueueJob } from '../crawl/queue-types.ts';
import type { JobStatus } from '../jobs.ts';
import { coverageCounts, type CoverageFacts } from '../measure/coverage.ts';
import { isSlug, PathEscapeError } from '../paths.ts';
import { LruCache } from './scores.ts';
import {
  CHECKPOINT_HEAD_BYTES, isCheckpointV2Head, isFileIn, isJobId, isSetId, isSnapshotId, openIn, readPrefixIn, readTextIn, resolveIn,
} from './validate.ts';

const STATES = new Set(['queued', 'running', 'done', 'failed', 'cancelled']);

/** Thrown for a status file that exists but is not a JobStatus (corruption). */
export class CorruptJobError extends Error {}

function parseJob(id: string, text: string): JobStatus {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new CorruptJobError(`jobs/${id}.json is not JSON`);
  }
  const j = v as Partial<JobStatus> | null;
  if (!j || typeof j !== 'object' || j.id !== id || !STATES.has(String(j.state)) || typeof j.kind !== 'string') {
    throw new CorruptJobError(`jobs/${id}.json is not a JobStatus for ${id}`);
  }
  return j as JobStatus;
}

/**
 * The status of job `id` under `home` (ARIADNE_HOME), or null when the id is malformed, there is no
 * status file, or the file (or the jobs directory) is a symlink or resolves outside `home`.
 * Throws CorruptJobError for a file that is not a JobStatus of that id. A running job whose cancel
 * sentinel (jobs/<id>.cancel) exists reads cancelRequested: true.
 */
export function loadJobIn(home: string, id: string): JobStatus | null {
  if (!isJobId(id)) return null;
  let text: string | null;
  try {
    text = readTextIn(home, 'jobs', `${id}.json`);
  } catch (e) {
    if (e instanceof PathEscapeError) return null;
    throw e;
  }
  if (text === null) return null;
  const job = parseJob(id, text);
  // `ariadne jobs cancel` writes only the sentinel for a running job (its owner owns the status
  // file), so a running job reads cancelRequested from the sentinel too.
  if (job.state === 'running' && !job.cancelRequested && sentinelIn(home, id)) return { ...job, cancelRequested: true };
  return job;
}

/** Whether ARIADNE_HOME/jobs/<id>.cancel is a regular file (never through a symlink). */
function sentinelIn(home: string, id: string): boolean {
  try {
    return isFileIn(home, 'jobs', `${id}.cancel`);
  } catch {
    return false;
  }
}

/**
 * Every job under `home`, in queue order (queuedAt, then id). `active` keeps queued and running
 * jobs only. Names that are not `<job id>.json`, symlinks, files outside `home` and corrupt files are
 * skipped, so one bad entry never breaks the list.
 */
export function listJobsIn(home: string, o: { active?: boolean } = {}): JobStatus[] {
  let names: string[];
  try {
    names = readdirSync(resolveIn(home, 'jobs'));
  } catch {
    return []; // no jobs directory, or it resolves outside home
  }
  const out: JobStatus[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -'.json'.length);
    if (!isJobId(id)) continue;
    try {
      const job = loadJobIn(home, id);
      if (job && (!o.active || job.state === 'queued' || job.state === 'running')) out.push(job);
    } catch {
      // corrupt: skipped
    }
  }
  out.sort((a, b) => (a.queuedAt < b.queuedAt ? -1 : a.queuedAt > b.queuedAt ? 1 : a.id < b.id ? -1 : 1));
  return out;
}

/**
 * The crawl sets an active job targets (CrawlSetSummary.running, ui-crawl-sets-list): for every
 * queued or running job under `home`, its QueueJob file ARIADNE_HOME/queue/<id>.json (C9, immutable
 * once written; jobs share their QueueJob's id) names the set in `setId`. A job with no queue file
 * (a measure job), a queue file that is not a QueueJob of that id, or one that is a symlink or
 * resolves outside `home`, targets no set. Only `id` and `setId` are read: crawl-run-queue owns the
 * rest of the QueueJob shape.
 */
export function activeSetIdsIn(home: string): Set<string> {
  const out = new Set<string>();
  for (const job of listJobsIn(home, { active: true })) {
    let text: string | null;
    try {
      text = readTextIn(home, 'queue', `${job.id}.json`);
    } catch {
      continue; // a symlink, or outside home
    }
    if (text === null) continue;
    try {
      const q = JSON.parse(text) as { id?: unknown; setId?: unknown } | null;
      if (q && typeof q === 'object' && q.id === job.id && typeof q.setId === 'string') out.add(q.setId);
    } catch {
      // not JSON: targets no set
    }
  }
  return out;
}

// ---------- the run queue (ui-crawl-progress, C11 loadQueue) ----------

/** A QueueJob file is a few hundred bytes; anything past this is not one and is never parsed. */
export const MAX_QUEUE_FILE_BYTES = 64 * 1024;
const QUEUE_JOB_KEYS = new Set(['jobVersion', 'id', 'kind', 'target', 'setId', 'createdAt', 'createdBy', 'args', 'repeat']);

/**
 * ARIADNE_HOME/queue/<id>.json as a QueueJob of `id`, or null when there is none, it is a symlink or
 * resolves outside `home`, it is larger than MAX_QUEUE_FILE_BYTES, or it is not a QueueJob of that id
 * (exact keys and value types). The read side checks the shape only; the worker re-validates the
 * file as untrusted input (owner, mode, the crawl argv) before it runs it (src/crawl/queue.ts).
 */
export function readQueueJobIn(home: string, id: string): QueueJob | null {
  if (!isJobId(id)) return null;
  let head: Buffer | null;
  try {
    head = readPrefixIn(home, MAX_QUEUE_FILE_BYTES + 1, 'queue', `${id}.json`);
  } catch {
    return null; // a symlink, outside home, or unreadable
  }
  if (head === null || head.length > MAX_QUEUE_FILE_BYTES) return null;
  let v: unknown;
  try {
    v = JSON.parse(head.toString('utf8'));
  } catch {
    return null;
  }
  return isQueueJob(v, id) ? v : null;
}

function isQueueJob(v: unknown, id: string): v is QueueJob {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const j = v as Record<string, unknown>;
  if (Object.keys(j).some((k) => !QUEUE_JOB_KEYS.has(k))) return false;
  const r = j.repeat as Record<string, unknown> | null;
  return j.jobVersion === 1 && j.id === id
    && (j.kind === 'crawl-set-chunk' || j.kind === 'exemplar-batch')
    && isSlug(j.target)
    && (j.setId === null || isSetId(j.setId))
    && typeof j.createdAt === 'string'
    && (j.createdBy === 'cli' || j.createdBy === 'ui')
    && Array.isArray(j.args) && j.args.every((a) => typeof a === 'string')
    && typeof r === 'object' && r !== null && !Array.isArray(r)
    && (r.until === 'frontier-empty' || r.until === 'once')
    && (r.maxChunks === null || (Number.isSafeInteger(r.maxChunks) && (r.maxChunks as number) >= 1));
}

const RANK: Record<JobStatus['state'], number> = { running: 0, queued: 1, done: 2, failed: 2, cancelled: 2 };

/**
 * The run queue under `home` (C11 loadQueue): every queued job, i.e. every JobStatus of a queue kind
 * (crawl-set-chunk, exemplar-batch) whose QueueJob file reads as one, with `jobs[i]` the QueueJob of
 * `status[i]`. Order: running first, then queued by queuedAt then id (first in, first out), then the
 * finished, failed and cancelled ones, most recently finished first. A status or queue file that is
 * a symlink, resolves outside `home`, or is corrupt is skipped, so one bad entry never breaks the
 * list. Read-only: a running status whose owner died is reported as it is (`ariadne jobs list` and the
 * worker mark crashed jobs, never the read library).
 */
export function loadQueueIn(home: string): { jobs: QueueJob[]; status: JobStatus[] } {
  const entries: { job: QueueJob; status: JobStatus }[] = [];
  for (const status of listJobsIn(home)) {
    if (status.kind !== 'crawl-set-chunk' && status.kind !== 'exemplar-batch') continue;
    const job = readQueueJobIn(home, status.id);
    if (job) entries.push({ job, status });
  }
  const finished = (s: JobStatus): number => Date.parse(s.finishedAt ?? '') || 0;
  // listJobsIn returns queuedAt-then-id order, and the sort is stable.
  entries.sort((a, b) => {
    const r = RANK[a.status.state] - RANK[b.status.state];
    if (r !== 0) return r;
    if (RANK[a.status.state] === 2) return finished(b.status) - finished(a.status) || (a.status.id < b.status.id ? -1 : 1);
    return 0;
  });
  return { jobs: entries.map((e) => e.job), status: entries.map((e) => e.status) };
}

// ---------- one member's live progress (ui-crawl-progress, C11 loadProgress) ----------

/**
 * The largest checkpoint.json loadProgress parses. A member's checkpoint holds its whole graph (the
 * fixture crawl's 1 000 states are about 32 MB), so this covers large crawls while keeping what one
 * UI request parses bounded; a larger file is refused with CheckpointTooLargeError before a byte of
 * its body is read.
 */
export const MAX_CHECKPOINT_BYTES = 64 * 1024 * 1024;

/** loadProgress: the member's checkpoint.json is larger than MAX_CHECKPOINT_BYTES (the view shows its designed "too large" state). */
export class CheckpointTooLargeError extends Error {}

/**
 * Parsed progress by checkpoint identity: `${dev}:${ino}:${size}:${mtimeMs}` from fstat on the opened
 * descriptor. The page re-renders once a second while a crawl runs, so an unchanged checkpoint is
 * parsed once; a rewrite (the crawler writes a new file and renames it: a new inode, size or mtime)
 * is parsed again. A CheckpointV2 that fails validation (corrupt, wrong shape) is cached as null, so
 * it is not re-parsed on every refresh either. @internal Exported for tests.
 */
export const progressCache = new LruCache<string, NonNullable<JobStatus['progress']> | null>(16);

const NO_PROGRESS = Symbol('no progress');

/** The progress a CheckpointV2's text describes, or NO_PROGRESS for one that is corrupt or of the wrong shape. */
function progressOf(text: string): NonNullable<JobStatus['progress']> | typeof NO_PROGRESS {
  let cp: { checkpointVersion?: unknown; phase?: unknown; mode?: unknown; frontier?: { entries?: unknown }; graph?: { states?: unknown } } | null;
  try {
    cp = JSON.parse(text);
  } catch {
    return NO_PROGRESS;
  }
  if (!cp || typeof cp !== 'object' || cp.checkpointVersion !== 2) return NO_PROGRESS;
  const states = cp.graph?.states;
  if (!Array.isArray(states) || !states.every((s) => typeof s === 'object' && s !== null)) return NO_PROGRESS;
  const facts = states as CoverageFacts[];
  const phase = typeof cp.phase === 'string' ? cp.phase : typeof cp.mode === 'string' ? cp.mode : null;
  if (phase === null) return NO_PROGRESS;
  const entries = cp.frontier?.entries;
  return {
    phase,
    done: facts.filter((s) => s.explored === true).length,
    total: null,
    ...(Array.isArray(entries) ? { frontier: entries.length } : {}),
    states: facts.length,
    coverage: coverageCounts(facts),
  };
}

/**
 * The live progress of run directory `runDir` under the runs root `root`, from its CheckpointV2 (C8):
 * { phase: checkpoint phase ?? mode, done: explored states, total: null, frontier: frontier entries,
 * states: graph states, coverage: counts by the one coverage rule (src/measure/coverage.ts) }.
 * graph.json lags a resumed crawl, so live status reads the checkpoint, never listSnapshots.
 * The file is opened once (openIn: confined, no symlink) and everything is read from that descriptor:
 * its fstat identity keys progressCache, then its first CHECKPOINT_HEAD_BYTES must open a CheckpointV2,
 * then its size must be at most MAX_CHECKPOINT_BYTES (else CheckpointTooLargeError), then it is parsed.
 * Null when `runDir` is not a snapshot id, the directory or checkpoint.json is a symlink or resolves
 * outside `root`, there is no checkpoint.json, it is not a CheckpointV2, or it is corrupt.
 */
export function loadProgressIn(root: string, runDir: string): JobStatus['progress'] {
  if (!isSnapshotId(runDir)) return null;
  let fd: number | null;
  try {
    fd = openIn(root, runDir, 'checkpoint.json');
  } catch {
    return null; // a symlink, or outside the runs root
  }
  if (fd === null) return null;
  try {
    const st = fstatSync(fd);
    const key = `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
    const hit = progressCache.get(key);
    if (hit !== undefined) return hit === null ? null : structuredClone(hit);
    const head = Buffer.alloc(CHECKPOINT_HEAD_BYTES);
    const n = readSync(fd, head, 0, CHECKPOINT_HEAD_BYTES, 0);
    if (!isCheckpointV2Head(head.subarray(0, n))) return null;
    if (st.size > MAX_CHECKPOINT_BYTES) throw new CheckpointTooLargeError(`checkpoint.json of ${runDir} is larger than ${MAX_CHECKPOINT_BYTES} bytes`);
    const bytes = Buffer.alloc(st.size);
    let got = 0;
    while (got < st.size) {
      const k = readSync(fd, bytes, got, st.size - got, got);
      if (k === 0) break;
      got += k;
    }
    const progress = progressOf(bytes.subarray(0, got).toString('utf8'));
    if (progress === NO_PROGRESS) {
      if (got === st.size) progressCache.set(key, null); // a short read is not this file's last word
      return null;
    }
    progressCache.set(key, progress);
    return structuredClone(progress);
  } catch (e) {
    if (e instanceof CheckpointTooLargeError) throw e;
    return null;
  } finally {
    closeSync(fd);
  }
}
