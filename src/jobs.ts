// The jobs registry (contract C9): ARIADNE_HOME/jobs/<id>.json holds one mutable JobStatus, rewritten
// atomically by whichever process owns the job, and ARIADNE_HOME/jobs/<id>.cancel is the cancel
// sentinel. The read side (loadJob, listJobs) is src/read/queue.ts; this file holds the types, the
// paths and the two writes the `ariadne jobs` subcommands make (cancel, crashed marking).
//
// First created by ui-scaffold-guards. crawl-run-queue (2a) adds the writer, heartbeat and worker,
// and ui-measure-action (3a) the measure job: they extend this file and never change the types.
// LockHandle and acquireLockHandle() stay in src/lock.ts.
import { existsSync } from 'node:fs';
import type { CoverageCounts } from './read/index.ts';
import { JOB_ID_RE } from './read/validate.ts';
import { ensurePrivateDir, homePath, writePrivateAtomic } from './paths.ts';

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

/** ARIADNE_HOME/jobs/<id>.cancel, the cancel sentinel. */
export function jobCancelPath(id: string): string {
  return homePath('jobs', `${checkedId(id)}.cancel`);
}

// ---------- writes ----------

function pidAlive(pid: number | null): boolean {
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
 * job has no owner yet, so it becomes 'cancelled' here; a running one gets cancelRequested and its
 * owner honours the sentinel; a terminal one is returned unchanged (idempotent).
 */
export function cancelJob(job: JobStatus, now = new Date()): JobStatus {
  ensurePrivateDir(jobsDir());
  writePrivateAtomic(jobCancelPath(job.id), `${now.toISOString()}\n`);
  if (job.state === 'queued') {
    const next: JobStatus = { ...job, state: 'cancelled', cancelRequested: true, finishedAt: now.toISOString(), pid: null };
    writeJobStatus(next);
    return next;
  }
  if (job.state === 'running') {
    const next: JobStatus = { ...job, cancelRequested: true };
    writeJobStatus(next);
    return next;
  }
  return job;
}

/** Whether the cancel sentinel of `id` exists (the owner's shouldStop() reads it). */
export function cancelRequested(id: string): boolean {
  return existsSync(jobCancelPath(id));
}
