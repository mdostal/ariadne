// The jobs registry (contract C9): ARIADNE_HOME/jobs/<id>.json holds one mutable JobStatus, rewritten
// atomically by whichever process owns the job, and ARIADNE_HOME/jobs/<id>.cancel is the cancel
// sentinel. The read side (loadJob, listJobs) is src/read/queue.ts; this file holds the types, the
// paths and the two writes the `ariadne jobs` subcommands make (cancel, crashed marking), and the
// owner-side writes (newJobId, registerJob, updateJob, heartbeat) that ui-measure-action added.
//
// First created by ui-scaffold-guards. crawl-run-queue (2a) adds the writer, heartbeat and worker,
// the 10-minute stale-heartbeat rule (isStale, SEC MIN-2) and the additive JobStatus.appVersion,
// and ui-measure-action (3a) the measure job: they extend this file and never change the types.
// LockHandle and acquireLockHandle() stay in src/lock.ts.
import { randomBytes } from 'node:crypto';
import { closeSync, constants, existsSync, fchmodSync, fstatSync, openSync, renameSync, writeSync } from 'node:fs';
import type { CoverageCounts } from './read/index.ts';
import { loadJobIn } from './read/queue.ts';
import { JOB_ID_RE } from './read/validate.ts';
import { bootId, pidNamespace } from './proc-identity.ts';
import { ariadneHome, ensurePrivateDir, homePath, openPrivateExclusive, writePrivateAtomic } from './paths.ts';

// ---------- C9 types (verbatim) ----------

export type JobKind = 'measure' | 'crawl-set-chunk'
  | 'exemplar-batch' | 'curves-derive' | 'curves-accept';  // last three: Epic 2 registers handlers
export type JobErrorCode = 'stale-graph' | 'lock-held' | 'invalid-config' | 'not-found'
  | 'running' | 'cancelled' | 'crashed' | 'internal'
  // Additive to C9 (crawl follow-ups, review F3 and B-2): the run queue's two wait limits, so an outage
  // is told from a bug. 'app-unreachable': the start page's app version stayed unreadable for
  // queue.appVersionUnknownLimitSec; 'sign-in-failed': the sign-in before a chunk kept failing (not a
  // refusal) for as long.
  | 'app-unreachable' | 'sign-in-failed';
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
  /**
   * Additive to C9, present only on crawl-set-chunk jobs (crawl-run-queue, triage t-031): the app
   * version each member's latest chunk saw (null: none detected), and the last change seen between
   * two chunks of one member (null: none). `refused` is true when queue.appVersionChange 'refuse'
   * stopped the job there.
   */
  appVersion?: AppVersionRecord;
  /**
   * Additive to C9, queued kinds only (dead-page triage, review round 2): who `pid` is, recorded by the
   * worker with it: the host's boot id, the pid's start time (clock ticks since boot) and the pid
   * namespace the worker ran in (src/lock.ts). A reader in the same boot and namespace can then tell a
   * reused pid from the worker, and one elsewhere knows it cannot see the worker at all (isOrphaned).
   * Absent in older job files (their pid is judged as before).
   */
  pidBoot?: string | null; pidStart?: string | null; pidNs?: string | null;
  /**
   * Additive to C9, crawl-set-chunk jobs of a role that signs in (D16, hang-fix rebase): when the worker
   * signed the role in, while no chunk has run on that session yet (a cycle that then backed off for an
   * unreadable app version, or was stopped, keeps it). A chunk that finds itself signed out on such a
   * session fails the job, as one that began with a sign-in in its own cycle does. null or absent: none.
   */
  signInUnused?: string | null;
  /**
   * Additive to C9, crawl-set-chunk jobs of a role that signs in (crawl follow-ups, review B-1): the
   * chunks in a row that stopped "signed out: unverified:" (the guard could not check a page). The
   * second in a row on a fresh sign-in fails the job; a chunk that did not stop signed out clears it.
   * Absent: none.
   */
  unverifiedStops?: number;
  /**
   * Additive to C9, crawl-set-chunk jobs (crawl follow-ups, review F1): the cycles that ran a chunk. A
   * cycle that only waited (an app version that could not be read, a sign-in to try again, a session
   * spent waiting for the host load) is not one, so repeat.maxChunks bounds chunks, not waits. Absent in
   * job files written before it: `cycle` stands in for it there (every cycle counted, as before).
   */
  chunksRun?: number;
  /**
   * Additive to C9, queued kinds (crawl follow-ups, review F4): what a queued job is waiting for, for
   * `queue list` and the UI: the start page's app version ('version'), a sign-in to try again
   * ('sign-in'), or the host load ('load'); since when (the first wait of the run), for which member,
   * and the time it is tried again (null: as soon as the load allows). null or absent: not waiting.
   */
  waitingFor?: { reason: 'version' | 'sign-in' | 'load'; since: string; member: string | null; notBefore: string | null } | null;
  /**
   * Additive to C9, crawl-set-chunk jobs only (crawl-run-queue): consecutive cycles that added no state
   * and completed no chunk although the host load let them work (`stalls`, which fail the job at 3),
   * cycles that made no progress because the session was spent waiting for the host load
   * (`loadWaits`, which fail it only after LOAD_WAIT_LIMIT_MS (24 h) in a row, counted from
   * `loadWaitSince`), and the time before which the worker does not run the job again (exponential
   * backoff). null or absent: none (any progress clears it).
   */
  backoff?: {
    stalls: number; notBefore: string; loadWaits?: number; loadWaitSince?: string;
    /**
     * Review round 2 (N2): start-page app version readings that failed in a row where the chunk needed
     * the version (queue.appVersionChange 'refuse', or a member's first chunk), and when the first of
     * them was. They never count as stalls; queue.appVersionUnknownLimitSec of them fail the job. Absent
     * when the last reading worked.
     */
    versionWaits?: number; versionWaitSince?: string;
    /**
     * Crawl follow-ups (review B-2): sign-ins before a chunk that failed in a row for a reason that is not
     * a refusal (a network error, a timeout, the app unreachable), and when the first of them was. Each
     * backs off as a version wait does; queue.appVersionUnknownLimitSec of them fail the job
     * 'sign-in-failed'. Absent when the last sign-in worked.
     */
    signInWaits?: number; signInWaitSince?: string;
    /**
     * Review round 2 (N2): what the job was waiting for, in words. No longer written (crawl follow-ups,
     * F4: JobStatus.waitingFor says it structured); read in older job files only.
     */
    waitingFor?: string;
  } | null;
}

/** JobStatus.appVersion (additive to C9, t-031). */
export interface AppVersionRecord {
  members: Record<string, string | null>;
  change: { member: string; from: string; to: string; cycle: number; refused: boolean } | null;
}

/**
 * C11: every subcommand's --json output. Declared once, here, next to JobErrorCode; src/cli/json.ts
 * (measure-skeleton) re-exports both, with CliError and printEnvelope.
 */
export interface CliEnvelope<T> { ok: boolean; data?: T; jobId?: string;
  error?: { code: JobErrorCode; message: string } }

export const JOB_ERROR_CODES: readonly JobErrorCode[] = [
  'stale-graph', 'lock-held', 'invalid-config', 'not-found', 'running', 'cancelled', 'crashed', 'internal', 'app-unreachable', 'sign-in-failed',
];
export const JOB_STATES: readonly JobStatus['state'][] = ['queued', 'running', 'done', 'failed', 'cancelled'];
export const ACTIVE_STATES: readonly JobStatus['state'][] = ['queued', 'running'];

/** A job id: `${UTC stamp}-${rand4}`. Declared once, with isJobId, in src/read/validate.ts (SEC MOD-4). */
export { JOB_ID_RE };

/** A running job whose pid is dead and whose last heartbeat is older than this is marked failed/crashed. */
export const CRASH_HEARTBEAT_SEC = 120;
/**
 * SEC MIN-2: a running job whose last heartbeat is older than this is marked failed/crashed whatever
 * its pid (a reused pid looks alive). Every owner heartbeats at least every 5 s, so this is 120 missed beats.
 */
export const STALE_HEARTBEAT_SEC = 600;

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

/**
 * Whether a running job is a ghost: its pid is dead and its heartbeat (else its start) is older than 120 s.
 * Crawl follow-ups (review F6): a job whose worker recorded its boot and pid namespace (JobStatus.pidBoot,
 * pidNs) in another boot or namespace than this process's is never one: its pid cannot be looked up from
 * here, so only isStale's STALE_HEARTBEAT_SEC (10 minutes) applies to it, as docs/decisions.md says.
 */
export function isCrashed(job: JobStatus, now = Date.now()): boolean {
  if (job.state !== 'running') return false;
  if (typeof job.pidBoot === 'string' && typeof job.pidNs === 'string' && (job.pidBoot !== bootId() || job.pidNs !== pidNamespace())) return false;
  if (pidAlive(job.pid)) return false;
  const beat = Date.parse(job.heartbeatAt ?? job.startedAt ?? job.queuedAt);
  return !Number.isFinite(beat) || now - beat > CRASH_HEARTBEAT_SEC * 1000;
}

/**
 * Whether a running job must be marked failed/crashed: isCrashed (dead pid, heartbeat older than
 * 120 s), or, whatever the pid, a heartbeat (else start) older than STALE_HEARTBEAT_SEC (SEC MIN-2).
 */
export function isStale(job: JobStatus, now = Date.now()): boolean {
  if (job.state !== 'running') return false;
  if (isCrashed(job, now)) return true;
  const beat = Date.parse(job.heartbeatAt ?? job.startedAt ?? job.queuedAt);
  return !Number.isFinite(beat) || now - beat > STALE_HEARTBEAT_SEC * 1000;
}

/** Marks `job` failed/crashed when isStale() says so and returns what the caller should see. */
export function markCrashedIfStale(job: JobStatus, now = Date.now()): JobStatus {
  return isStale(job, now) ? markCrashed(job, new Date(now)) : job;
}

/** Rewrites a job's status file atomically (0600, ARIADNE_HOME/jobs made 0700). */
export function writeJobStatus(job: JobStatus): void {
  ensurePrivateDir(jobsDir());
  writePrivateAtomic(jobStatusPath(job.id), `${JSON.stringify(job, null, 2)}\n`);
}

/**
 * Marks a ghost job failed/crashed and returns the new status (the caller passes a job isCrashed() or
 * isStale() accepted, or one it knows to be orphaned and says why in `message`).
 */
export function markCrashed(job: JobStatus, now = new Date(), message?: string): JobStatus {
  const beat = Date.parse(job.heartbeatAt ?? job.startedAt ?? job.queuedAt);
  message ??= pidAlive(job.pid) && Number.isFinite(beat)
    ? `process ${job.pid} sent no heartbeat for ${Math.round((now.getTime() - beat) / 1000)} s`
    : `process ${job.pid ?? '(none)'} ended without a final status`;
  const next: JobStatus = { ...job, state: 'failed', finishedAt: now.toISOString(), error: { code: 'crashed', message } };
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
  for (let attempt = 0; ; attempt++) {
    const job = newJobStatus(newJobId(now), kind, fields, now);
    try {
      createJobStatus(job);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 20) continue;
      throw e;
    }
    return job;
  }
}

/** A fresh 'queued' JobStatus for `id` (nothing written). */
export function newJobStatus(id: string, kind: JobKind, fields: Partial<Pick<JobStatus, 'member' | 'lastRunDir' | 'cycle'>> = {}, now = new Date()): JobStatus {
  return {
    id, kind, state: 'queued', cycle: fields.cycle ?? 0,
    queuedAt: now.toISOString(), startedAt: null, finishedAt: null, pid: null, heartbeatAt: null,
    cancelRequested: false, member: fields.member ?? null, lastRunDir: fields.lastRunDir ?? null,
    exitCode: null, error: null, progress: null, checkpointSec: null,
  };
}

/**
 * Writes the status file of a new job exclusively (0600, in a 0700 jobs directory): throws EEXIST
 * when a status for that id exists. The run queue uses it to give a job its QueueJob's id.
 */
export function createJobStatus(job: JobStatus): void {
  ensurePrivateDir(jobsDir());
  const fd = openPrivateExclusive(jobStatusPath(job.id));
  try {
    writeSync(fd, `${JSON.stringify(job, null, 2)}\n`);
  } finally {
    closeSync(fd);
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

// ---------- the job log (SEC MIN-3; ui-measure-action, shared with the run queue) ----------

/** SEC MIN-3: a job log never grows past this many bytes; its last line is then LOG_TRUNCATED. */
export const JOB_LOG_MAX_BYTES = 1024 * 1024;
export const LOG_TRUNCATED = 'log truncated';

/**
 * ARIADNE_HOME/jobs/<id>.log, opened by the job's owner itself: created 0600 (O_NOFOLLOW, so a
 * symlink planted there is refused). By default it is appended to until JOB_LOG_MAX_BYTES; the line
 * that would cross the cap is replaced by LOG_TRUNCATED and nothing is written after it (a measure
 * job). With `rotate` (a multi-day run-queue job) the full log is renamed to `<id>.log.1` (replacing
 * the previous one) and a new one is started, so the job keeps logging and keeps at most two files,
 * 2 x JOB_LOG_MAX_BYTES, on disk.
 */
export class JobLog {
  private fd: number | null;
  private size: number;
  private full = false;

  constructor(private readonly path: string, private readonly o: { rotate?: boolean } = {}) {
    this.fd = JobLog.open(path);
    this.size = fstatSync(this.fd).size;
  }

  private static open(path: string): number {
    const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    fchmodSync(fd, 0o600);
    return fd;
  }

  /** Never throws: a log that cannot be written or rotated stops logging (it must not break its caller, e.g. the crawler's log callback). */
  line(text: string): void {
    try {
      this.write(text);
    } catch {
      this.full = true;
    }
  }

  private write(text: string): void {
    if (this.fd === null || this.full) return;
    const buf = Buffer.from(`${text.replace(/\n+$/, '')}\n`, 'utf8');
    const tail = Buffer.byteLength(`${LOG_TRUNCATED}\n`);
    if (this.o.rotate && this.size + buf.length > JOB_LOG_MAX_BYTES && this.size > 0) {
      closeSync(this.fd);
      this.fd = null;
      try {
        renameSync(this.path, `${this.path}.1`);
      } catch {
        // Cannot rotate: reopen the same file and stop at the cap like a measure job's log.
        this.fd = JobLog.open(this.path);
        this.size = fstatSync(this.fd).size;
        this.full = true;
        if (this.size + tail <= JOB_LOG_MAX_BYTES) this.size += writeSync(this.fd, `${LOG_TRUNCATED}\n`);
        return;
      }
      this.fd = JobLog.open(this.path);
      this.size = 0;
    }
    if (!this.o.rotate && this.size + buf.length + tail > JOB_LOG_MAX_BYTES) {
      this.full = true;
      if (this.size + tail <= JOB_LOG_MAX_BYTES) this.size += writeSync(this.fd, `${LOG_TRUNCATED}\n`);
      return;
    }
    this.size += writeSync(this.fd, buf.length > JOB_LOG_MAX_BYTES ? buf.subarray(0, JOB_LOG_MAX_BYTES) : buf);
  }

  close(): void {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
  }
}
