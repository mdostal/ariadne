// The jobs registry (contract C9): ARIADNE_HOME/jobs/<id>.json holds one mutable JobStatus, rewritten
// atomically by whichever process owns the job, and ARIADNE_HOME/jobs/<id>.cancel is the cancel
// sentinel. The read side (loadJob, listJobs) is src/read/queue.ts; this file holds the types, the
// paths and the two writes the `ariadne jobs` subcommands make (cancel, crashed marking), and the
// owner-side writes (newJobId, registerJob, updateJob, heartbeat) that ui-measure-action added.
//
// First created by ui-scaffold-guards. crawl-run-queue (2a) adds the writer, heartbeat and worker,
// and ui-measure-action (3a) the measure job: they extend this file and never change the types.
// LockHandle and acquireLockHandle() stay in src/lock.ts.
import { randomBytes } from 'node:crypto';
import { closeSync, existsSync, writeSync } from 'node:fs';
import type { CoverageCounts } from './read/index.ts';
import { loadJobIn } from './read/queue.ts';
import { JOB_ID_RE } from './read/validate.ts';
import { ariadneHome, ensurePrivateDir, homePath, openPrivateExclusive, writePrivateAtomic } from './paths.ts';

// ---------- C9 types (verbatim) ----------

export type JobKind = 'measure' | 'crawl-set-chunk'
  | 'exemplar-batch' | 'curves-derive' | 'curves-accept';  // last three: Epic 2 registers handlers
export type JobErrorCode = 'stale-graph' | 'lock-held' | 'invalid-config' | 'not-found'
  | 'running' | 'cancelled' | 'crashed' | 'internal';
export interface JobStatus {               // ARIADNE_HOME/jobs/<id>.json, MUTABLE, rewritten atomically
  id: string; kind: JobKind;               // queued jobs share the QueueJob id
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; cycle: number;  // +1 per re-queue
  queuedAt: string; startedAt: string | null; finishedAt: string | null;
  pid: number | null; heartbeatAt: string | null;   // a dead pid + stale heartbeat => 'failed'/'crashed'
  cancelRequested: boolean;                // set via the jobs/<id>.cancel sentinel; the owner honours it
  member: string | null;                   // crawl-set member (viewport) this cycle runs
  lastRunDir: string | null; exitCode: number | null; error: { code: JobErrorCode; message: string } | null;
  progress: { phase: string; done: number; total: number | null;
              frontier?: number; states?: number; coverage?: CoverageCounts } | null;
  checkpointSec: number | null;            // last chunk's checkpoint time (R3)
}

/**
 * C11: every subcommand's --json output. Declared once, here, next to JobErrorCode; src/cli/json.ts
 * (measure-skeleton) re-exports both, with CliError and printEnvelope.
 */
export interface CliEnvelope<T> { ok: boolean; data?: T; jobId?: string;
  error?: { code: JobErrorCode; message: string } }

export const JOB_ERROR_CODES: readonly JobErrorCode[] = [
  'stale-graph', 'lock-held', 'invalid-config', 'not-found', 'running', 'cancelled', 'crashed', 'internal',
];
export const JOB_STATES: readonly JobStatus['state'][] = ['queued', 'running', 'done', 'failed', 'cancelled'];
export const ACTIVE_STATES: readonly JobStatus['state'][] = ['queued', 'running'];

/** A job id: `${UTC stamp}-${rand4}`. Declared once, with isJobId, in src/read/validate.ts (SEC MOD-4). */
export { JOB_ID_RE };

/** A running job whose pid is dead and whose last heartbeat is older than this is marked failed/crashed. */
export const CRASH_HEARTBEAT_SEC = 120;

// ---------- paths ----------

/** ARIADNE_HOME/jobs. Never creates anything. */
export function jobsDir(): string {
  return homePath('jobs');
}

function checkedId(id: string): string {
  if (!JOB_ID_RE.test(id)) throw new Error(`Not a job id: ${JSON.stringify(String(id).slice(0, 80))}`);
  return id;
}

/** ARIADNE_HOME/jobs/<id>.json; throws for a malformed id or a path that leaves ARIADNE_HOME. */
export function jobStatusPath(id: string): string {
  return homePath('jobs', `${checkedId(id)}.json`);
}

/** ARIADNE_HOME/jobs/<id>.log, the job's own log (0600, at most 1 MiB; never shown by the UI). */
export function jobLogPath(id: string): string {
  return homePath('jobs', `${checkedId(id)}.log`);
}

/** ARIADNE_HOME/jobs/<id>.cancel, the cancel sentinel. */
export function jobCancelPath(id: string): string {
  return homePath('jobs', `${checkedId(id)}.cancel`);
}

// ---------- writes ----------

/** Whether process `pid` exists (EPERM counts: it exists, as another user's). */
export function pidAlive(pid: number | null): boolean {
  if (pid === null || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Whether a running job is a ghost: its pid is dead and its heartbeat (else its start) is older than 120 s. */
export function isCrashed(job: JobStatus, now = Date.now()): boolean {
  if (job.state !== 'running' || pidAlive(job.pid)) return false;
  const beat = Date.parse(job.heartbeatAt ?? job.startedAt ?? job.queuedAt);
  return !Number.isFinite(beat) || now - beat > CRASH_HEARTBEAT_SEC * 1000;
}

/** Rewrites a job's status file atomically (0600, ARIADNE_HOME/jobs made 0700). */
export function writeJobStatus(job: JobStatus): void {
  ensurePrivateDir(jobsDir());
  writePrivateAtomic(jobStatusPath(job.id), `${JSON.stringify(job, null, 2)}\n`);
}

/** Marks a ghost job failed/crashed and returns the new status (the caller passes a job isCrashed() accepted). */
export function markCrashed(job: JobStatus, now = new Date()): JobStatus {
  const next: JobStatus = {
    ...job,
    state: 'failed',
    finishedAt: now.toISOString(),
    error: { code: 'crashed', message: `process ${job.pid ?? '(none)'} ended without a final status` },
  };
  writeJobStatus(next);
  return next;
}

/**
 * Cancels a job. Always writes the ARIADNE_HOME/jobs/<id>.cancel sentinel for a known job. A queued
 * job has no owner yet, so it becomes 'cancelled' here, before the sentinel appears (a worker that
 * starts in between finds it cancelled). A running job's status file is not touched at all: its
 * owner owns that file, sees the sentinel at its next check, and every owner write (updateJob) and
 * every read (loadJob) reports cancelRequested from the sentinel. So neither order of "owner writes
 * its final status" and "cancel arrives" can put a stale status back. A terminal one is returned
 * unchanged (idempotent). Returns the status as the caller should see it.
 */
export function cancelJob(job: JobStatus, now = new Date()): JobStatus {
  ensurePrivateDir(jobsDir());
  let next = job;
  if (job.state === 'queued') {
    next = { ...job, state: 'cancelled', cancelRequested: true, finishedAt: now.toISOString(), pid: null };
    writeJobStatus(next);
  } else if (job.state === 'running') {
    next = { ...job, cancelRequested: true };
  }
  writePrivateAtomic(jobCancelPath(job.id), `${now.toISOString()}\n`);
  return next;
}

/** Whether the cancel sentinel of `id` exists (the owner's shouldStop() reads it). */
export function cancelRequested(id: string): boolean {
  return existsSync(jobCancelPath(id));
}

// ---------- owner-side writes (ui-measure-action; crawl-run-queue reuses them) ----------

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A fresh job id, `${UTC stamp}-${rand4}` (C9, JOB_ID_RE): 20261123T101502Z-k3x9. */
export function newJobId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const rand = [...randomBytes(4)].map((b) => ID_ALPHABET[b % ID_ALPHABET.length]).join('');
  return `${stamp}-${rand}`;
}

/**
 * Registers a new job: writes ARIADNE_HOME/jobs/<id>.json in state 'queued' with a fresh id, created
 * exclusively (an id already taken is drawn again), 0600, in a 0700 jobs directory. `fields` sets
 * the C9 fields the owner knows up front (member, lastRunDir, cycle); the rest start empty.
 */
export function registerJob(kind: JobKind, fields: Partial<Pick<JobStatus, 'member' | 'lastRunDir' | 'cycle'>> = {}, now = new Date()): JobStatus {
  ensurePrivateDir(jobsDir());
  for (let attempt = 0; ; attempt++) {
    const job: JobStatus = {
      id: newJobId(now), kind, state: 'queued', cycle: fields.cycle ?? 0,
      queuedAt: now.toISOString(), startedAt: null, finishedAt: null, pid: null, heartbeatAt: null,
      cancelRequested: false, member: fields.member ?? null, lastRunDir: fields.lastRunDir ?? null,
      exitCode: null, error: null, progress: null, checkpointSec: null,
    };
    let fd: number;
    try {
      fd = openPrivateExclusive(jobStatusPath(job.id));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 20) continue;
      throw e;
    }
    try {
      writeSync(fd, `${JSON.stringify(job, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    return job;
  }
}

/**
 * The owner's rewrite of its job: the current status file with `patch` applied, written atomically.
 * cancelRequested is never cleared here: it stays true once the file or the cancel sentinel says so,
 * so an owner's progress write cannot undo a concurrent `ariadne jobs cancel`. Throws when the job
 * has no status file.
 */
export function updateJob(id: string, patch: Partial<Omit<JobStatus, 'id' | 'kind'>>): JobStatus {
  const current = loadJobIn(ariadneHome(), id);
  if (!current) throw new Error(`No job ${id}`);
  const next: JobStatus = { ...current, ...patch, id: current.id, kind: current.kind };
  next.cancelRequested = current.cancelRequested || patch.cancelRequested === true || cancelRequested(id);
  writeJobStatus(next);
  return next;
}

/** Sets heartbeatAt to now (C9: a dead pid plus a stale heartbeat is a crashed job). */
export function heartbeat(id: string, now = new Date()): JobStatus {
  return updateJob(id, { heartbeatAt: now.toISOString() });
}
