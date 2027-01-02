// The run queue (contract C9, crawl-run-queue): immutable QueueJob files under ARIADNE_HOME/queue/ and
// ONE hand-started worker, `ariadne queue run [--watch]`, guarded by ARIADNE_HOME/queue/worker.lock.
//
// Single lock owner (R22). Each cycle the worker acquires the crawl lock ONCE, as a LockHandle
// (src/lock.ts; never redeclared here), passes it to runCrawlSet({ lockHeld }), which never acquires
// it again, and releases it at the end of the cycle; the lock is never held while the worker sleeps,
// so manual crawls interleave between cycles. The worker never spawns `ariadne crawl`: it runs
// runCrawlSet in-process, so every D3/D4/D11 guard of a manual crawl applies to a queued one.
//
// A crawl-set-chunk cycle advances exactly one crawl-set member by one session (--session-limit,
// --chunk-states), rotating through the set's viewports in order and skipping finished members. The
// QueueJob file never changes: a repeating job is re-queued as a new status cycle (cycle + 1, state
// 'queued', a new queuedAt), which sends it to the FIFO tail (round-robin), under the same id.
// Completed chunks are read only from each member's CheckpointV2.chunk.completed; nothing here counts
// chunks (QueueJob.repeat.maxChunks bounds status cycles).
//
// Queue files are untrusted input (SEC MOD-5): before a job runs, its file must be a regular file
// owned by this uid and not group- or world-writable, must pass the QueueJob schema, and its args are
// re-parsed with the `ariadne crawl` validator (src/cli/crawl-args.ts) and must name the config the
// set was created with. Any failure marks the job failed 'invalid-config' before a browser launches.
// Resource ceilings (SEC MOD-7): a free-space floor (queue.minFreeBytes) before each cycle and every
// DISK_CHECK_EVERY_STATES new states during one; below it the member stops resumably and the job fails
// 'internal' / 'disk floor'.
// App versions (triage t-031): before each chunk the worker reads the app version the member's start
// page reports (a read-only probe page, src/crawl/probe-browser.ts) and compares it with the member's
// previous chunk; a change is warned about, or refused (queue.appVersionChange), and shown in
// JobStatus.appVersion. During the chunk the crawler compares what it sees with that version (t-044,
// CrawlOptions.expectedAppVersion): a change it records is the member's version and the job's last
// change; under 'refuse' the session ends there and the job fails 'stale-graph'. The probe is bounded
// and stops with the worker (probeAppVersion); a version it could not read is unknown, which 'refuse'
// never takes as unchanged: the chunk is not run and the job backs off (crawlSetChunkHandler).
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, rmSync, statfsSync, writeSync, existsSync } from 'node:fs';
import { join as joinPath, sep } from 'node:path';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { ConfigError, signInFor, type CrawlConfig, type PolitenessConfig, type ResolvedViewport } from '../config.ts';
import { redactAuthText, SignInStopped, signInDue, signInTestUser, type SignInOptions } from '../auth.ts';
import { AuthRefused, signInName } from '../clerk.ts';
import { canonicalCrawlArgv, crawlConfigFor, parseCrawlArgv, type CrawlArgs } from '../cli/crawl-args.ts';
import {
  cancelJob, cancelRequested, createJobStatus, heartbeat, isStale, JobLog, jobCancelPath, jobLogPath, jobStatusPath, markCrashed, newJobId,
  newJobStatus, pidAlive, updateJob, type AppVersionRecord, type JobErrorCode, type JobStatus,
} from '../jobs.ts';
import type { AppVersionChange } from '../model.ts';
import { acquireLock, acquireLockHandle, bootId, LockError, pidNamespace, processStartTime, waitForLoad, type LockHandle } from '../lock.ts';
import { ariadneHome, confine, ensurePrivateDir, homePath, isSlug, openPrivateExclusive, runsRoot as runsRootOf } from '../paths.ts';
import { listJobsIn, loadJobIn } from '../read/queue.ts';
import { readCrawlSetManifest } from '../read/sets.ts';
import { isJobId, NotFoundError } from '../read/validate.ts';
import { captureSummary, type Checkpoint } from '../crawler.ts';
import type { Graph } from '../model.ts';
import { APP_VERSION_SCRIPT, normalizeAppVersion } from './app-version.ts';
import { CrawlModeError } from './frontier.ts';
import { awaitTeardown, openProbePage, PROBE_TEARDOWN_LIMIT_MS, ProbeRefusedError, type ProbePage } from './probe-browser.ts';
import { boundedStep, killBrowserProcess, PAGE_STEP_GRACE_MS, PAGE_STEP_TIMEOUT_MS, STOP_POLL_MS, StepCutError, withTimeout } from './browser-process.ts';
import { ROBOTS_MAX_CRAWL_DELAY_SEC, ROBOTS_TIMEOUT_MS } from './robots.ts';
import { isSetId, runCrawlSet, type CrawlerHandle, type CrawlSetDeps, type CrawlSetManifest } from './crawl-set.ts';
import type { QueueJob } from './queue-types.ts';

// ---------- C9 (verbatim) ----------

// QueueJob is declared in ./queue-types.ts (no runtime imports, so src/read can name it; ui-crawl-progress).
export type { QueueJob } from './queue-types.ts';

export interface WorkerContext {
  lock: LockHandle; home: string; runsRoot: string;
  log(m: string): void; shouldStop(): boolean; updateStatus(p: Partial<JobStatus>): void;
}

export interface JobHandler { kind: QueueJob['kind']; run(job: QueueJob, ctx: WorkerContext): Promise<JobStatus> }

// ---------- constants ----------

/** The worker's heartbeat (and cancel-sentinel poll) interval: far inside the 120 s and 10-minute crash rules. */
export const HEARTBEAT_MS = 5_000;
/** SEC MOD-7: free space is checked again after this many new states of the running member. */
export const DISK_CHECK_EVERY_STATES = 50;
/** How often a running cycle reads its member's state count from the checkpoint (progress, disk floor). */
export const PROGRESS_POLL_MS = 1_000;
/** A cycle that adds no state and completes no chunk is a stall: the job waits STALL_BACKOFF_MS x 2^(n-1) before its next cycle... */
export const STALL_BACKOFF_MS = 60_000;
/** ...and fails ('internal', 'no progress') at this many consecutive stalls. */
export const MAX_STALLS = 3;
/** A cycle spent waiting for the host load never fails the job; its backoff doubles up to this. */
export const LOAD_BACKOFF_CAP_MS = 10 * 60_000;
/** ...but after this long of consecutive load-waiting cycles with no progress, the job fails ('internal', 'no progress under sustained load'). */
export const LOAD_WAIT_LIMIT_MS = 24 * 3_600_000;

/**
 * Review round 2 (N2): a cycle whose start-page app version could not be read, where the chunk needs it
 * (queue.appVersionChange 'refuse' with a previous version, or a member's first chunk), runs no chunk and
 * waits STALL_BACKOFF_MS x 2^(n-1), at most this long, before the next reading. It never counts as a
 * stall; queue.appVersionUnknownLimitSec of such readings in a row fail the job.
 */
export const VERSION_BACKOFF_CAP_MS = 10 * 60_000;

/** The n-th (from 1) backoff: base x 2^(n-1), at most `cap`. */
export function backoffMs(n: number, base: number, cap = Number.POSITIVE_INFINITY): number {
  return Math.min(cap, base * 2 ** Math.max(0, n - 1));
}
/** `queue run --watch`: how often an idle worker looks at the queue again. */
export const WATCH_POLL_MS = 2_000;
/** The message of a disk-floor stop (code 'internal'; C9 has no dedicated code). */
export const DISK_FLOOR = 'disk floor';
/** Bounds on a QueueJob's args (SEC MOD-5): a queued crawl argv is short. */
const MAX_ARGS = 64;
const MAX_ARG_CHARS = 4096;
const QUEUE_JOB_KEYS = ['jobVersion', 'id', 'kind', 'target', 'setId', 'createdAt', 'createdBy', 'args', 'repeat'];

// ---------- paths ----------

/** ARIADNE_HOME/queue. Never creates anything. */
export function queueDir(): string {
  return homePath('queue');
}

/** ARIADNE_HOME/queue/<id>.json; throws for a malformed id. */
export function queueJobPath(id: string): string {
  if (!isJobId(id)) throw new Error(`Not a job id: ${JSON.stringify(String(id).slice(0, 80))}`);
  return homePath('queue', `${id}.json`);
}

/** ARIADNE_HOME/queue/worker.lock: one worker at a time (R14). */
export function workerLockPath(): string {
  return homePath('queue', 'worker.lock');
}

// ---------- the QueueJob schema (SEC MOD-5) ----------

/** Checks `v` against QueueJob (exact keys and value types) and returns it; throws ConfigError. */
export function validateQueueJob(v: unknown, id?: string): QueueJob {
  const fail = (why: string): never => {
    throw new ConfigError(`queue file${id ? ` ${id}` : ''} is not a QueueJob: ${why}`);
  };
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail('not an object');
  const j = v as Record<string, unknown>;
  const extra = Object.keys(j).filter((k) => !QUEUE_JOB_KEYS.includes(k));
  if (extra.length > 0) fail(`unknown key ${JSON.stringify(extra[0])}`);
  if (j.jobVersion !== 1) fail('jobVersion must be 1');
  if (typeof j.id !== 'string' || !isJobId(j.id)) fail('id must be a job id');
  if (id !== undefined && j.id !== id) fail(`id ${JSON.stringify(j.id)} is not the file's id`);
  if (j.kind !== 'crawl-set-chunk' && j.kind !== 'exemplar-batch') fail('kind must be crawl-set-chunk or exemplar-batch');
  if (!isSlug(j.target)) fail('target must be a slug');
  if (j.setId !== null && !isSetId(j.setId)) fail('setId must be a set id or null');
  if (j.kind === 'crawl-set-chunk' && j.setId === null) fail('a crawl-set-chunk job names its set');
  if (typeof j.createdAt !== 'string' || !Number.isFinite(Date.parse(j.createdAt))) fail('createdAt must be an ISO time');
  if (j.createdBy !== 'cli' && j.createdBy !== 'ui') fail('createdBy must be cli or ui');
  if (!Array.isArray(j.args) || j.args.length > MAX_ARGS || !j.args.every((a) => typeof a === 'string' && a.length <= MAX_ARG_CHARS && !a.includes('\0'))) {
    fail(`args must be at most ${MAX_ARGS} strings`);
  }
  const r = j.repeat as Record<string, unknown> | null;
  if (typeof r !== 'object' || r === null || Array.isArray(r) || Object.keys(r).some((k) => k !== 'until' && k !== 'maxChunks')) fail('repeat must be { until, maxChunks }');
  if (r!.until !== 'frontier-empty' && r!.until !== 'once') fail('repeat.until must be frontier-empty or once');
  if (r!.maxChunks !== null && !(Number.isSafeInteger(r!.maxChunks) && (r!.maxChunks as number) >= 1)) fail('repeat.maxChunks must be a positive integer or null');
  // SEC MOD-7: a UI-created job always carries a finite chunk bound.
  if (j.createdBy === 'ui' && r!.maxChunks === null) fail('a job created by the UI needs repeat.maxChunks');
  return v as QueueJob;
}

/**
 * Reads ARIADNE_HOME/queue/<id>.json as untrusted input (SEC MOD-5): opened without following a
 * symlink, it must be a regular file owned by this uid and not writable by group or others, and must
 * pass validateQueueJob. Throws NotFoundError when there is no such file, ConfigError otherwise.
 */
export function readQueueJob(id: string): QueueJob {
  const path = queueJobPath(id);
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new NotFoundError(`No queue file for job ${id}`);
    if (code === 'ELOOP') throw new ConfigError(`queue file ${id} is a symlink`);
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new ConfigError(`queue file ${id} is not a regular file`);
    const uid = process.getuid?.();
    if (uid !== undefined && st.uid !== uid) throw new ConfigError(`queue file ${id} is owned by uid ${st.uid}, not ${uid}`);
    if ((st.mode & 0o022) !== 0) throw new ConfigError(`queue file ${id} is writable by group or others (mode ${(st.mode & 0o777).toString(8)})`);
    let v: unknown;
    try {
      v = JSON.parse(readFileSync(fd, 'utf8'));
    } catch {
      throw new ConfigError(`queue file ${id} is not JSON`);
    }
    return validateQueueJob(v, id);
  } finally {
    closeSync(fd);
  }
}

// ---------- enqueue, list, remove ----------

/**
 * Writes a new job: ARIADNE_HOME/queue/<id>.json (the QueueJob, created exclusively, 0600, in a 0700
 * queue directory) and then ARIADNE_HOME/jobs/<id>.json (JobStatus 'queued', cycle 0). The queue file
 * comes first, so every status the worker can see has its queue file. Returns both.
 */
export function addJob(fields: Omit<QueueJob, 'jobVersion' | 'id' | 'createdAt'>, now = new Date()): { job: QueueJob; status: JobStatus } {
  ensurePrivateDir(queueDir());
  for (let attempt = 0; ; attempt++) {
    const id = newJobId(now);
    const job = validateQueueJob({ jobVersion: 1, id, kind: fields.kind, target: fields.target, setId: fields.setId, createdAt: now.toISOString(), createdBy: fields.createdBy, args: fields.args, repeat: fields.repeat });
    let fd: number;
    try {
      fd = openPrivateExclusive(queueJobPath(id));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 20) continue;
      throw e;
    }
    try {
      writeSync(fd, `${JSON.stringify(job, null, 2)}\n`);
    } finally {
      closeSync(fd);
    }
    const status = newJobStatus(id, job.kind, { cycle: 0, member: null, lastRunDir: null }, now);
    try {
      createJobStatus(status);
    } catch (e) {
      rmSync(queueJobPath(id), { force: true });
      if ((e as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 20) continue;
      throw e;
    }
    return { job, status };
  }
}

/** D16: the queue's own bound on a sign-in, past role.signIn.totalTimeoutMs (its bounded cleanup). */
export const SIGN_IN_MARGIN_MS = 30_000;
/**
 * Crawl follow-ups (review B-4): when the queue's own bound fires, how long it waits for the sign-in to
 * end after aborting it (its bounded cleanup closes or kills its browser) before it kills the sign-in's
 * browser by its pid itself. Either way no sign-in browser outlives the cycle's crawl lock.
 */
export const SIGN_IN_CLEANUP_WAIT_MS = 10_000;
const SIGN_IN_TIMED_OUT = Symbol('sign-in timed out');

/**
 * Crawl follow-ups (review F4): what a queued job waits for, in words, for `queue list` and the job log
 * (JobStatus.waitingFor; the UI has its own words for it).
 */
export function waitingText(w: NonNullable<JobStatus['waitingFor']>): string {
  const what = w.reason === 'version' ? `waiting for the app version of member ${w.member ?? '-'}`
    : w.reason === 'sign-in' ? `waiting to sign in again${w.member ? ` (member ${w.member})` : ''}`
      : 'waiting for the host load';
  return `${what} since ${w.since}${w.notBefore ? `, next try at ${w.notBefore}` : ''}`;
}

/** The kinds the run queue owns: only its worker ever runs them. */
function isQueueKind(kind: JobStatus['kind']): boolean {
  return kind === 'crawl-set-chunk' || kind === 'exemplar-batch';
}

/**
 * Dead-page triage review (finding 7a): a running queued-kind job counts as orphaned only once its
 * heartbeat is this old too. The worker beats every HEARTBEAT_MS (5 s); a pid that looks dead is not
 * enough on its own, because `queue list` run from another pid namespace (a sandbox or container
 * sharing ARIADNE_HOME) cannot see the worker's pid at all.
 */
export const ORPHAN_HEARTBEAT_SEC = 30;

/**
 * Dead-page triage (2026-12-03): a queued-kind job that says 'running' although the process it names
 * is gone. Only the worker runs these jobs, and it writes a final status at the end of every cycle; a
 * worker that was killed (SIGKILL after a hang) leaves 'running' behind, and `queue list` showed it
 * running for another 120 s (isCrashed). Now it is marked once its worker is gone (workerSeen) and its
 * heartbeat (else its start) is older than ORPHAN_HEARTBEAT_SEC.
 *
 * Review round 2: a worker that cannot be seen from here (another pid namespace, another boot) is never
 * marked by this rule, however long it has been quiet (frozen, SIGSTOPped): only isStale's
 * STALE_HEARTBEAT_SEC (10 minutes) applies to it, as to any job. A pid that is alive here but started
 * at another time than the worker's is a reused pid, so the worker is gone.
 */
export function isOrphaned(s: JobStatus, now = Date.now()): boolean {
  if (s.state !== 'running' || !isQueueKind(s.kind)) return false;
  const beat = Date.parse(s.heartbeatAt ?? s.startedAt ?? s.queuedAt);
  if (Number.isFinite(beat) && now - beat <= ORPHAN_HEARTBEAT_SEC * 1000) return false;
  return workerSeen(s) === 'gone';
}

/**
 * Whether a running job's worker process is alive as seen from this process. With the identity the
 * worker records (JobStatus.pidBoot, pidStart, pidNs): 'unseen' when this process is in another boot or
 * pid namespace (the pid means nothing here), else 'alive' only when the pid is alive and started when
 * the worker's did. A job file without it (older workers): by the pid alone, as before.
 */
export function workerSeen(s: Pick<JobStatus, 'pid' | 'pidBoot' | 'pidStart' | 'pidNs'>): 'alive' | 'gone' | 'unseen' {
  if (typeof s.pidBoot === 'string' && typeof s.pidStart === 'string' && typeof s.pidNs === 'string') {
    const boot = bootId();
    const ns = pidNamespace();
    if (boot === null || ns === null || boot !== s.pidBoot || ns !== s.pidNs) return 'unseen';
    return pidAlive(s.pid) && processStartTime(s.pid!) === s.pidStart ? 'alive' : 'gone';
  }
  return pidAlive(s.pid) ? 'alive' : 'gone';
}

/** This process's identity as JobStatus records it with its pid (workerSeen). */
export function workerIdentity(): Pick<JobStatus, 'pid' | 'pidBoot' | 'pidStart' | 'pidNs'> {
  return { pid: process.pid, pidBoot: bootId(), pidStart: processStartTime(process.pid), pidNs: pidNamespace() };
}

/** A status as `queue list`, `queue rm` and the worker must see it: a stale or orphaned running job marked failed/crashed first. */
function reconciled(s: JobStatus): JobStatus {
  if (isOrphaned(s)) return markCrashed(s, new Date(), `worker process ${s.pid ?? '(none)'} ended without a final status (cycle ${s.cycle})`);
  return isStale(s) ? markCrashed(s) : s;
}

/** One row of `queue list`: a job's status and its QueueJob (null when the file is missing or refused). */
export interface QueueEntry { status: JobStatus; job: QueueJob | null; problem: string | null }

/** Every queued-kind job (crawl-set-chunk, exemplar-batch) in queue order, stale running ones marked crashed. */
export function listQueue(): QueueEntry[] {
  const home = ariadneHome();
  const out: QueueEntry[] = [];
  for (const s of listJobsIn(home)) {
    if (!isQueueKind(s.kind)) continue;
    const status = reconciled(s);
    try {
      out.push({ status, job: readQueueJob(status.id), problem: null });
    } catch (e) {
      out.push({ status, job: null, problem: (e as Error).message });
    }
  }
  return out;
}

/** Thrown by removeJob: 'not-found' or 'running'. */
export class QueueError extends Error {
  constructor(readonly code: JobErrorCode, message: string) {
    super(message);
  }
}

/**
 * `queue rm <id>`: removes a job that is not running: a queued one is cancelled first (so a worker
 * that already read it sees 'cancelled'), then its queue file, status, sentinel and log are deleted.
 * A running job is refused ('running'); cancel it with `ariadne jobs cancel` instead.
 */
export function removeJob(id: string): JobStatus {
  const status = isJobId(id) ? loadJobIn(ariadneHome(), id) : null;
  if (!status || (status.kind !== 'crawl-set-chunk' && status.kind !== 'exemplar-batch')) throw new QueueError('not-found', `No queued job ${JSON.stringify(String(id).slice(0, 80))}`);
  const current = reconciled(status);
  if (current.state === 'running') throw new QueueError('running', `Job ${id} is running; cancel it with \`ariadne jobs cancel ${id}\``);
  const final = current.state === 'queued' ? cancelJob(current) : current;
  for (const p of [queueJobPath(id), jobStatusPath(id), jobCancelPath(id), jobLogPath(id), `${jobLogPath(id)}.1`]) rmSync(p, { force: true });
  return final;
}

// ---------- picking and rotation ----------

/** The handlers the worker runs, by kind. 'crawl-set-chunk' now; Epic 2 registers 'exemplar-batch'. */
const HANDLERS = new Map<QueueJob['kind'], QueueHandler>();

/** Registers the handler for a queued kind (one per kind). */
export function registerHandler(h: QueueHandler): void {
  HANDLERS.set(h.kind, h);
}

/**
 * The next job to run: the queued job of a handled kind with the oldest queuedAt, then the smallest
 * id (C9 FIFO). Re-queued jobs carry a new queuedAt, so they go to the tail: round-robin.
 */
export function pickNext(statuses: readonly JobStatus[], kinds: ReadonlySet<string> = new Set(HANDLERS.keys()), now = Date.now()): JobStatus | null {
  let best: JobStatus | null = null;
  for (const s of statuses) {
    if (s.state !== 'queued' || !kinds.has(s.kind) || backingOff(s, now)) continue;
    if (best === null || s.queuedAt < best.queuedAt || (s.queuedAt === best.queuedAt && s.id < best.id)) best = s;
  }
  return best;
}

/** Whether a queued job is waiting out a stall backoff at `now`. */
export function backingOff(s: JobStatus, now = Date.now()): boolean {
  const t = s.backoff ? Date.parse(s.backoff.notBefore) : Number.NaN;
  return Number.isFinite(t) && t > now;
}

/** A member with nothing left to run (D9): complete, or budget-exhausted (an overall cap was reached). */
export function memberFinished(status: CrawlSetManifest['members'][number]['status']): boolean {
  return status === 'complete' || status === 'budget-exhausted';
}

/**
 * The member the next cycle runs: the one after `last` in the set's viewport order (wrapping), skipping
 * finished members; the first unfinished viewport when `last` is null or not a member. Null when
 * every member is finished.
 */
export function nextMember(manifest: Pick<CrawlSetManifest, 'viewports' | 'members'>, last: string | null): string | null {
  const names = manifest.viewports.map((v) => v.name);
  const status = new Map(manifest.members.map((m) => [m.viewportName, m.status]));
  const at = last === null ? -1 : names.indexOf(last);
  for (let i = 1; i <= names.length; i++) {
    const name = names[(at + i + names.length) % names.length];
    if (!memberFinished(status.get(name) ?? 'pending')) return name;
  }
  return null;
}

// ---------- disk floor and app version ----------

/** Free bytes (for an unprivileged user) on the filesystem holding `path`, or its nearest existing ancestor. */
export function freeBytesAt(path: string): number {
  let p = path;
  while (!existsSync(p) && dirname(p) !== p) p = dirname(p);
  const st = statfsSync(p);
  return Number(st.bavail) * Number(st.bsize);
}

/**
 * Dead-page triage review (finding 1): the version probe could not be finished, so the version is
 * unknown (not "the start page reports none"). 'stuck': a probe step did not settle within its bound
 * (a start page whose renderer never yields answers no evaluate); 'stopped': the worker gave up on it
 * (a cancel, a signal, a disk floor), polled every STOP_POLL_MS (boundedStep, src/crawl/browser-process.ts).
 */
export class ProbeCutError extends StepCutError {}
/** How long a probe browser may take to close after a cut before its process is killed. */
const PROBE_CUT_CLOSE_WAIT_MS = 5_000;

/**
 * Reads the app version the start page reports, at `vp`, through the read-only probe page (every crawl
 * safety layer, robots.txt, the polite pause). Null: the start page reports none, or `giveUp` held
 * during the host-load wait.
 *
 * Every step (opening the probe, loading the start page, the load wait, the version read, the close)
 * is raced against a bound and against `giveUp`, polled every STOP_POLL_MS (boundedStep): a start page that
 * never settles can no longer hold a queue cycle, and a cancel or SIGTERM ends it within a second. A
 * cut throws ProbeCutError (the version is unknown) after the probe browser is closed, or its process
 * killed (src/crawl/browser-process.ts). What queue.appVersionChange does with an unknown version is
 * the chunk handler's (crawlSetChunkHandler). `stepMs` overrides PAGE_STEP_TIMEOUT_MS (tests).
 */
export async function probeAppVersion(
  cfg: CrawlConfig, vp: Pick<ResolvedViewport, 'width' | 'height'>, log: (m: string) => void = () => {}, giveUp: () => boolean = () => false,
  opts: { stepMs?: number; open?: typeof openProbePage; teardownMs?: number } = {},
): Promise<string | null> {
  // D4: the probe is a page load like any other, so it waits for the host load first (maxLoadAvg).
  if (!(await waitForLoad(cfg.politeness, log, undefined, giveUp))) return null;
  const stepMs = opts.stepMs ?? PAGE_STEP_TIMEOUT_MS;
  const pol = cfg.politeness;
  /** One probe step: `run()`, or ProbeCutError when `ms` pass or the worker gives up first (boundedStep). A step that lost is left running; the probe is closed after it. */
  const step = <T>(what: string, run: () => Promise<T>, ms: number): Promise<T> => boundedStep(what, run, ms, giveUp, (why, message) => new ProbeCutError(why, why === 'stuck'
    ? message.replace(/^the /, "the app version probe's ")
    : message.replace(/^stopped (before|during) the /, 'the app version probe was stopped $1 the ')));
  // Aborted when the open is given up on: the probe browser is closed then, or its process killed.
  const abandon = new AbortController();
  let probe: ProbePage | null = null;
  let opening: Promise<ProbePage> | null = null;
  const pids: number[] = [];
  try {
    // startUrlAsRoot: the version is read from the page the crawl's root() will load, redirects included.
    // handleSignals false: this worker owns SIGINT/SIGTERM (giveUp), and closes the probe itself.
    probe = await step('open', () => (opening = (opts.open ?? openProbePage)(cfg, {
      url: cfg.startUrl, viewport: { width: vp.width, height: vp.height }, startUrlAsRoot: true, requireHtmlDocument: true, log, signal: abandon.signal, handleSignals: false,
      onBrowserPid: (pid) => pids.push(pid),
    })), stepMs);
    const page = probe;
    // The goto's own waits: robots.txt (its fetch timeout, after a polite pause), the pause before the
    // load (up to the Crawl-delay cap), then the navigation. The host load was waited for just above.
    const pauseMs = Math.max(pol.actionDelayMs, ROBOTS_MAX_CRAWL_DELAY_SEC * 1000);
    // Review round 2 (N2): the start page is loaded as the crawler loads it (Crawler.startPageVersion):
    // to 'domcontentloaded', then a `load` wait of settleTimeoutMs that may fail. A page whose `load` came
    // late (a slow image, a long poll) failed every probe while the crawl itself ran.
    await step('start page load', () => page.goto(cfg.startUrl, { hostLoadWait: false, waitUntil: 'domcontentloaded' }), 2 * pauseMs + ROBOTS_TIMEOUT_MS + pol.navigationTimeoutMs + PAGE_STEP_GRACE_MS);
    await step('load wait', () => page.page.waitForLoadState('load', { timeout: pol.settleTimeoutMs }).catch(() => {}), pol.settleTimeoutMs + PAGE_STEP_GRACE_MS);
    return normalizeAppVersion(await step('version read', () => page.page.evaluate(APP_VERSION_SCRIPT), stepMs));
  } catch (e) {
    if (e instanceof ProbeCutError) log(`app version probe: ${e.message}; the version is unknown`);
    throw e;
  } finally {
    abandon.abort();
    // A probe that was cut may be wedged: its close is not waited for long (closeBrowserBounded kills
    // it). An open that was cut is closed by the abort; it is waited for so that no probe browser
    // outlives this call. Either wait has a last-resort bound (awaitTeardown).
    const opened = probe as ProbePage | null;
    const teardown = opened !== null ? opened.close(PROBE_CUT_CLOSE_WAIT_MS)
      : (opening as Promise<ProbePage> | null)?.then((p) => p.close(PROBE_CUT_CLOSE_WAIT_MS), () => {});
    if (teardown !== undefined) await awaitTeardown(teardown, pids, log, opts.teardownMs);
  }
}

// ---------- the worker ----------

/** What a queued kind's handler adds to C9's JobHandler: its pre-lock checks and the extra context it runs with. */
export interface QueueHandler extends JobHandler {
  /**
   * Everything checked before the lock and before any browser (SEC MOD-5): throws ConfigError (or
   * NotFoundError, CrawlModeError). Returns what the worker needs before the cycle: the runs root,
   * the disk floor, and data handed back to run() as ctx.prepared.
   */
  prepare(job: QueueJob): Prepared;
  run(job: QueueJob, ctx: QueueContext): Promise<JobStatus>;
}

export interface Prepared { runsRoot: string; minFreeBytes: number; politeness: PolitenessConfig; data: unknown }

/** Why the worker asked the running crawl to stop. */
export type StopReason = 'cancel' | 'disk' | 'signal';

/** WorkerContext plus what the run queue's handlers need (additive to C9). */
export interface QueueContext extends WorkerContext {
  status: JobStatus;
  prepared: Prepared;
  /** Hands the worker the running member's Crawler (it calls requestStop() for a cancel, a disk floor or a signal). */
  crawler(c: CrawlerHandle): void;
  /** Probes free space against the job's floor; below it, stops the crawler (reason 'disk') and returns false. */
  checkDisk(): boolean;
  /** Check free space after every this many new states (DISK_CHECK_EVERY_STATES). */
  diskCheckEvery: number;
  /** How often the running member's state count is read from its checkpoint (PROGRESS_POLL_MS). */
  progressMs: number;
  /** The stall backoff base (STALL_BACKOFF_MS) and the cap of a load wait's backoff (LOAD_BACKOFF_CAP_MS). */
  stallBackoffMs: number;
  loadBackoffCapMs: number;
  /** The absolute limit of consecutive load waits without progress (LOAD_WAIT_LIMIT_MS). */
  loadWaitLimitMs: number;
  /** The cap of the backoff after an app version that could not be read (VERSION_BACKOFF_CAP_MS). */
  versionBackoffCapMs: number;
  /** The host load reader (1-minute load average). */
  load: () => number;
  stopReason(): StopReason | null;
  deps: Partial<CrawlSetDeps>;
  detectAppVersion: (cfg: CrawlConfig, vp: ResolvedViewport, log: (m: string) => void) => Promise<string | null>;
  /** D16: signs a signed-in role's test user in again (default signInTestUser), under the lock the worker holds. */
  signIn: (cfg: CrawlConfig, o: SignInOptions) => Promise<unknown>;
  /** The queue's margin past role.signIn.totalTimeoutMs (SIGN_IN_MARGIN_MS) and its wait for the cleanup after it (SIGN_IN_CLEANUP_WAIT_MS). */
  signInMarginMs: number;
  signInCleanupWaitMs: number;
  signInTeardownWaitMs: number;
}

export interface WorkerOptions {
  /** Keep running when the queue is empty (`queue run --watch`). */
  watch?: boolean;
  /** The crawl-lock acquisition, called exactly once per cycle (tests count it). Default acquireLockHandle. */
  acquire?: (path?: string, info?: string) => LockHandle;
  /** runCrawlSet's seam (its `crawl`); `acquireLockHandle` is never used there, since the worker passes lockHeld. */
  deps?: Partial<CrawlSetDeps>;
  /** The app-version probe (default probeAppVersion). */
  detectAppVersion?: QueueContext['detectAppVersion'];
  /** D16: the sign-in run before a chunk whose storageState is missing or stale (default signInTestUser). */
  signIn?: QueueContext['signIn'];
  /** Free bytes at a path (default freeBytesAt). */
  freeBytes?: (path: string) => number;
  /** The worker's own messages (the CLI prints them to stderr). */
  log?: (m: string) => void;
  /** Aborting it stops the worker like SIGTERM. */
  signal?: AbortSignal;
  /** Install SIGINT/SIGTERM handlers (the CLI does). */
  handleSignals?: boolean;
  /** Stop after this many cycles (tests). */
  maxCycles?: number;
  pollMs?: number;
  heartbeatMs?: number;
  diskCheckEvery?: number;
  progressMs?: number;
  stallBackoffMs?: number;
  loadBackoffCapMs?: number;
  loadWaitLimitMs?: number;
  versionBackoffCapMs?: number;
  /** Tests: SIGN_IN_MARGIN_MS and SIGN_IN_CLEANUP_WAIT_MS. */
  signInMarginMs?: number;
  signInCleanupWaitMs?: number;
  /** Tests: overrides PROBE_TEARDOWN_LIMIT_MS for a sign-in browser's cleanup after its timeout. */
  signInTeardownWaitMs?: number;
  /** The host load reader the worker waits on before taking the lock (default: the 1-minute load average). */
  load?: () => number;
}

export interface WorkerResult {
  /** The cycles that ran a handler: job id, cycle number and member, in order. */
  cycles: { id: string; cycle: number; member: string | null; state: JobStatus['state'] }[];
  /** True when a signal (or options.signal) stopped the worker. */
  stopped: boolean;
  /** True when a non-watch worker stopped because another process held the crawl lock. */
  lockHeld: boolean;
}

/** The job error code for an error thrown before or during a cycle. */
export function queueErrorCode(e: unknown): JobErrorCode {
  if (e instanceof NotFoundError) return 'not-found';
  if (e instanceof ConfigError || e instanceof CrawlModeError || (e as { code?: unknown })?.code?.toString().startsWith('ERR_PARSE_ARGS')) return 'invalid-config';
  if (e instanceof LockError) return 'lock-held';
  return 'internal';
}

function sleep(ms: number, stop: () => boolean): Promise<void> {
  return new Promise((done) => {
    const until = Date.now() + ms;
    const tick = (): void => {
      if (stop() || Date.now() >= until) done();
      else setTimeout(tick, Math.min(100, until - Date.now()));
    };
    tick();
  });
}

/**
 * The run-queue worker. Takes queue/worker.lock (a second worker gets LockError, which the CLI
 * reports as 'lock-held'), marks stale running jobs crashed, then runs one cycle at a time: the
 * oldest queued job of a handled kind (pickNext), checked (SEC MOD-5) and floor-checked (SEC MOD-7)
 * before the crawl lock is taken, run under ONE crawl-lock acquisition passed as lockHeld, and the lock
 * released at once. Without `watch` it returns when no job is queued. SIGINT/SIGTERM (or `signal`)
 * stop the running crawler resumably, put its job back to 'queued' with the same cycle, and return.
 */
export async function runWorker(o: WorkerOptions = {}): Promise<WorkerResult> {
  const home = ariadneHome();
  const log = o.log ?? (() => {});
  const acquire = o.acquire ?? ((path?: string, info?: string) => acquireLockHandle(path, info));
  const freeBytes = o.freeBytes ?? freeBytesAt;
  const heartbeatMs = o.heartbeatMs ?? HEARTBEAT_MS;
  const load = o.load ?? (() => loadavg()[0]);
  ensurePrivateDir(home);
  ensurePrivateDir(queueDir());
  const releaseWorker = acquireLock(workerLockPath(), 'queue worker'); // LockError: another worker runs
  const result: WorkerResult = { cycles: [], stopped: false, lockHeld: false };
  /** Jobs whose wait for the crawl lock was already logged (one line per wait, not one per poll). */
  const busyNoted = new Set<string>();
  let signalled = false;
  let current: { crawler: CrawlerHandle | null; reason: StopReason | null } | null = null;
  const stopCurrent = (reason: StopReason): void => {
    if (!current) return;
    current.reason ??= reason;
    current.crawler?.requestStop();
  };
  const onSignal = (): void => {
    signalled = true;
    stopCurrent('signal');
  };
  if (o.handleSignals) {
    // SIGHUP too (dead-page triage review): the crawler's browser no longer closes itself on any of
    // them (handleSIGHUP false), so the worker stops the cycle resumably and the crawler closes it.
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    process.on('SIGHUP', onSignal);
  }
  o.signal?.addEventListener('abort', onSignal);
  if (o.signal?.aborted) signalled = true;
  try {
    // SEC MIN-2 / C9 crash rule, at worker start. This worker holds worker.lock, so no other worker
    // runs: a queued-kind job that says 'running' was left by a worker that died (dead-page triage),
    // whatever its heartbeat or its pid (a reused pid looks alive). It is marked failed/crashed now.
    for (const s of listJobsIn(home)) {
      if (s.state === 'running' && isQueueKind(s.kind) && s.pid !== process.pid) {
        const marked = markCrashed(s, new Date(), `worker process ${s.pid ?? '(none)'} ended without a final status (cycle ${s.cycle}); found when a worker started`);
        log(`job ${s.id}: ${marked.error!.message}; marked failed`);
      } else if (isStale(s)) markCrashed(s);
    }
    for (;;) {
      if (signalled) break;
      if (o.maxCycles !== undefined && result.cycles.length >= o.maxCycles) break;
      const statuses = listJobsIn(home).map(reconciled);
      const now = Date.now();
      const next = pickNext(statuses, undefined, now);
      if (next === null) {
        // Jobs waiting out a stall backoff: wait for the first (a non-watch worker too: they are queued).
        const backing = statuses.filter((s) => s.state === 'queued' && HANDLERS.has(s.kind as QueueJob['kind']) && backingOff(s, now));
        const waits = backing.map((s) => Date.parse(s.backoff!.notBefore) - now);
        if (!o.watch && waits.length === 0) break;
        const poll = o.pollMs ?? WATCH_POLL_MS;
        // Review round 2 (N2): a backoff can be 10 minutes long. A job cancelled (or removed) while the
        // worker waits for it ends the wait, checked about once a second, so the worker does not sleep
        // out a backoff nobody waits for any more.
        let checked = Date.now();
        const gone = (): boolean => {
          if (Date.now() - checked < 1000) return false;
          checked = Date.now();
          return backing.some((s) => cancelRequested(s.id) || loadJobIn(home, s.id)?.state !== 'queued');
        };
        await sleep(waits.length > 0 ? (o.watch ? Math.min(poll, ...waits) : Math.min(...waits)) : poll, () => signalled || (backing.length > 0 && gone()));
        continue;
      }
      const outcome = await runCycle(next);
      if (outcome === 'lock-busy') {
        if (!o.watch) {
          result.lockHeld = true;
          break;
        }
        await sleep(o.pollMs ?? WATCH_POLL_MS, () => signalled);
      }
    }
  } finally {
    o.signal?.removeEventListener('abort', onSignal);
    if (o.handleSignals) {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      process.off('SIGHUP', onSignal);
    }
    releaseWorker();
  }
  result.stopped = signalled;
  return result;

  /** One cycle of job `status`. Returns 'lock-busy' when another process held the crawl lock (nothing changed). */
  async function runCycle(status: JobStatus): Promise<'ran' | 'lock-busy' | 'skipped'> {
    const id = status.id;
    const iso = (): string => new Date().toISOString();
    const fail = (code: JobErrorCode, message: string, patch: Partial<JobStatus> = {}): void => {
      updateJob(id, { state: 'failed', finishedAt: iso(), exitCode: 1, error: { code, message }, pid: null, ...patch });
      log(`job ${id}: failed (${code}): ${message}`);
    };
    // A cancel that raced the pick: the job never runs.
    if (cancelRequested(id)) {
      const latest = loadJobIn(home, id);
      if (latest && latest.state === 'queued') cancelJob(latest);
      return 'skipped';
    }
    let jlog: JobLog | null = null;
    try {
      jlog = new JobLog(jobLogPath(id), { rotate: true });
    } catch (e) {
      fail('internal', `cannot open the job log: ${(e as Error).message}`);
      return 'skipped';
    }
    const line = (m: string): void => jlog?.line(`${iso()} ${m}`);
    try {
      let job: QueueJob;
      let handler: QueueHandler | undefined;
      let prepared: Prepared;
      try {
        job = readQueueJob(id);
        if (job.kind !== status.kind) throw new ConfigError(`queue file ${id} is kind ${job.kind}, its status ${status.kind}`);
        handler = HANDLERS.get(job.kind);
        if (!handler) throw new ConfigError(`no handler for kind ${job.kind}`);
        prepared = handler.prepare(job);
      } catch (e) {
        const code = queueErrorCode(e);
        line(`refused before the lock (${code}): ${(e as Error).message}`);
        fail(code === 'internal' ? 'internal' : code, (e as Error).message);
        return 'skipped';
      }
      // SEC MOD-7: the disk floor, before the lock and before any browser.
      const floorOk = (): boolean => freeBytes(prepared.runsRoot) >= prepared.minFreeBytes;
      if (!floorOk()) {
        line(`${DISK_FLOOR}: less than ${prepared.minFreeBytes} bytes free under ${prepared.runsRoot}; not run`);
        fail('internal', DISK_FLOOR);
        return 'skipped';
      }
      // D4: wait for the host load BEFORE taking the crawl lock, so no session (and no lock time) is
      // spent load-paused. A cancel or a signal ends the wait; the job then never ran.
      const pol = prepared.politeness;
      if (pol.maxLoadAvg && load() > pol.maxLoadAvg) {
        // Crawl follow-ups (review F4): `queue list` and the UI show the wait while it lasts.
        const was = loadJobIn(home, id)?.waitingFor;
        const since = was?.reason === 'load' ? was.since : iso();
        try {
          updateJob(id, { waitingFor: { reason: 'load', since, member: status.member, notBefore: null } });
        } catch {
          // the status file is gone: the cycle below finds out
        }
        let ok: boolean;
        try {
          ok = await waitForLoad(pol, line, load, () => signalled || cancelRequested(id));
        } finally {
          // Clear the wait marker on timeout too, before the outer handler records the failure.
          try {
            if (loadJobIn(home, id)?.state === 'queued') updateJob(id, { waitingFor: null });
          } catch {
            // as above
          }
        }
        if (!ok) return 'skipped';
      }
      // ONE crawl-lock acquisition per cycle (R22).
      let lock: LockHandle;
      try {
        lock = acquire(undefined, `queue job ${id}`);
      } catch (e) {
        if (!(e instanceof LockError)) throw e;
        if (!busyNoted.has(id)) {
          busyNoted.add(id);
          line(`crawl lock held by another crawl; job stays queued until it is free (${e.message})`);
          log(`job ${id}: the crawl lock is held by another crawl; waiting`);
        }
        return 'lock-busy';
      }
      busyNoted.delete(id);
      current = { crawler: null, reason: signalled ? 'signal' : null };
      const cycle = status.cycle;
      let timer: ReturnType<typeof setInterval> | null = null;
      let final: JobStatus;
      try {
        updateJob(id, { state: 'running', ...workerIdentity(), startedAt: iso(), heartbeatAt: iso(), finishedAt: null, exitCode: null, error: null, progress: { phase: 'crawl', done: 0, total: null } });
        line(`cycle ${cycle} started (pid ${process.pid})`);
        log(`job ${id}: cycle ${cycle}`);
        const cur = current;
        // Review round 1 (finding 3): the active stop check reads the cancel sentinel itself, so the
        // 250 ms polls and the checks around the sign-in never wait up to HEARTBEAT_MS (5 s) to see it.
        const activeStopReason = (): StopReason | null => {
          if (current === cur && cur.reason === null && cancelRequested(id)) stopCurrent('cancel');
          return cur.reason;
        };
        const pollCancel = (): void => {
          void activeStopReason();
        };
        pollCancel();
        timer = setInterval(() => {
          try {
            heartbeat(id);
          } catch {
            // the next status write retries
          }
          pollCancel();
        }, heartbeatMs);
        timer.unref?.();
        const ctx: QueueContext = {
          lock, home, runsRoot: prepared.runsRoot,
          log: line,
          shouldStop: () => activeStopReason() !== null,
          updateStatus: (p) => {
            updateJob(id, { heartbeatAt: iso(), ...p });
          },
          status: loadJobIn(home, id) ?? status,
          prepared,
          crawler: (c) => {
            cur.crawler = c;
            if (cur.reason !== null) c.requestStop();
          },
          checkDisk: () => {
            if (floorOk()) return true;
            line(`${DISK_FLOOR}: less than ${prepared.minFreeBytes} bytes free under ${prepared.runsRoot}; stopping the member`);
            stopCurrent('disk');
            return false;
          },
          diskCheckEvery: o.diskCheckEvery ?? DISK_CHECK_EVERY_STATES,
          progressMs: o.progressMs ?? PROGRESS_POLL_MS,
          stallBackoffMs: o.stallBackoffMs ?? STALL_BACKOFF_MS,
          loadBackoffCapMs: o.loadBackoffCapMs ?? LOAD_BACKOFF_CAP_MS,
          loadWaitLimitMs: o.loadWaitLimitMs ?? LOAD_WAIT_LIMIT_MS,
          versionBackoffCapMs: o.versionBackoffCapMs ?? VERSION_BACKOFF_CAP_MS,
          load,
          stopReason: () => activeStopReason(),
          deps: o.deps ?? {},
          detectAppVersion: o.detectAppVersion ?? ((cfg, vp, l) => probeAppVersion(cfg, vp, l, () => activeStopReason() !== null)),
          signIn: o.signIn ?? signInTestUser,
          signInMarginMs: o.signInMarginMs ?? SIGN_IN_MARGIN_MS,
          signInCleanupWaitMs: o.signInCleanupWaitMs ?? SIGN_IN_CLEANUP_WAIT_MS,
          signInTeardownWaitMs: o.signInTeardownWaitMs ?? PROBE_TEARDOWN_LIMIT_MS,
        };
        try {
          final = await handler.run(job, ctx);
        } catch (e) {
          const code = queueErrorCode(e);
          line(`cycle ${cycle} failed (${code}): ${(e as Error).message}`);
          if (code === 'internal' && e instanceof Error && e.stack) line(e.stack);
          final = { ...(loadJobIn(home, id) ?? status), state: 'failed', exitCode: 1, error: { code, message: (e as Error).message } };
        }
      } finally {
        if (timer !== null) clearInterval(timer);
        lock.release();
      }
      // The worker's stop reasons win over the handler's own decision.
      // Review round 1 (finding 3): recheck the cancel sentinel before finalizing so a cancelled job
      // always ends 'cancelled' and never 'done' with cancelRequested: true.
      if (cancelRequested(id)) current.reason = 'cancel';
      const reason = current.reason;
      current = null;
      const now = iso();
      const base: Partial<JobStatus> = {
        member: final.member, lastRunDir: final.lastRunDir, progress: final.progress, checkpointSec: final.checkpointSec,
        heartbeatAt: now, pid: null, ...(final.appVersion ? { appVersion: final.appVersion } : {}),
        ...(final.backoff !== undefined ? { backoff: final.backoff } : {}),
        ...(final.signInUnused !== undefined ? { signInUnused: final.signInUnused } : {}),
        ...(final.unverifiedStops !== undefined ? { unverifiedStops: final.unverifiedStops } : {}),
        ...(final.chunksRun !== undefined ? { chunksRun: final.chunksRun } : {}),
        ...(final.waitingFor !== undefined ? { waitingFor: final.waitingFor } : {}),
      };
      let written: JobStatus;
      if (reason === 'signal' && final.state !== 'failed') {
        // Resumable: back to 'queued' with the same cycle, queuedAt (its place in the queue) and member
        // turn (the pre-cycle member, so the interrupted member is the next one again).
        // Review F1: a chunk a signal cut short is run again under the same cycle: not counted either.
        written = updateJob(id, { ...base, member: status.member, chunksRun: status.chunksRun, state: 'queued', startedAt: null, finishedAt: null, exitCode: null, error: null });
        line(`cycle ${cycle} stopped by a signal; job back to queued`);
      } else if (reason === 'cancel') {
        written = updateJob(id, { ...base, waitingFor: null, state: 'cancelled', finishedAt: now, exitCode: null, error: { code: 'cancelled', message: 'cancelled by `ariadne jobs cancel`' } });
        line(`cycle ${cycle} cancelled`);
      } else if (reason === 'disk') {
        written = updateJob(id, { ...base, state: 'failed', finishedAt: now, exitCode: 1, error: { code: 'internal', message: DISK_FLOOR } });
        line(`cycle ${cycle} stopped: ${DISK_FLOOR}; job failed`);
      } else if (final.state === 'queued') {
        // Re-queue: a new status cycle at the FIFO tail (round-robin), same job id.
        written = updateJob(id, { ...base, state: 'queued', cycle: cycle + 1, queuedAt: now, startedAt: null, finishedAt: null, exitCode: null, error: null });
        const b = written.backoff;
        const w = written.waitingFor;
        const why = w ? ` (${waitingText({ ...w, notBefore: null })}: not before ${w.notBefore ?? b?.notBefore ?? 'now'})` : !b ? '' : ` (no progress ${b.stalls}x: not before ${b.notBefore})`;
        line(`cycle ${cycle} done; re-queued as cycle ${cycle + 1}${why}`);
      } else {
        written = updateJob(id, { ...base, state: final.state, finishedAt: now, exitCode: final.state === 'done' ? 0 : final.exitCode ?? 1, error: final.error });
        line(`cycle ${cycle} done; job ${final.state}${final.error ? ` (${final.error.code}: ${final.error.message})` : ''}`);
      }
      // Dead-page triage: the worker log says when a job ends badly, not only the job's own log.
      if (written.state === 'failed') log(`job ${id}: cycle ${cycle} failed (${written.error?.code ?? 'internal'}): ${written.error?.message ?? 'no message'}`);
      else if (written.state === 'cancelled') log(`job ${id}: cycle ${cycle} cancelled`);
      result.cycles.push({ id, cycle, member: written.member, state: written.state });
      return 'ran';
    } catch (e) {
      // Anything unexpected outside the handler: the job fails 'internal', the worker goes on.
      line(`internal error: ${(e as Error).message}`);
      try {
        fail('internal', (e as Error).message);
      } catch {
        // the status file is gone
      }
      current = null;
      return 'skipped';
    } finally {
      jlog?.close();
    }
  }
}

// ---------- the crawl-set-chunk handler ----------

interface ChunkPrep { args: CrawlArgs; cfg: CrawlConfig; manifest: CrawlSetManifest }

/** The member's checkpoint, or null (no snapshot yet, no checkpoint, or unreadable). */
function memberCheckpoint(root: string, snapshotId: string | null): Checkpoint | null {
  if (snapshotId === null) return null;
  try {
    // Decoded from bytes: readFileSync(path, 'utf8') refuses a file over V8's string limit in UTF-8 bytes.
    return JSON.parse(readFileSync(join(confine(root, snapshotId), 'checkpoint.json')).toString('utf8')) as Checkpoint;
  } catch {
    return null;
  }
}

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The validation `queue add` and the worker share: parsed args, the config, and the job's set (ConfigError otherwise). */
export function prepareCrawlSetChunk(job: Pick<QueueJob, 'target' | 'setId' | 'args'>): ChunkPrep & { runsRoot: string } {
  let args: CrawlArgs;
  try {
    args = parseCrawlArgv(job.args, { queued: true });
  } catch (e) {
    throw new ConfigError(`queued crawl arguments are invalid: ${(e as Error).message}`);
  }
  // The stored argv must be canonical: what `queue add` wrote, byte for byte, in that form.
  const canonical = canonicalCrawlArgv(args);
  if (canonical.length !== job.args.length || canonical.some((a, i) => a !== job.args[i])) {
    throw new ConfigError('queued crawl arguments are not in the form `queue add` writes');
  }
  const cfg = crawlConfigFor(args);
  if (cfg.target !== job.target) throw new ConfigError(`config ${args.configPath} is for target ${cfg.target}, not ${job.target}`);
  if (job.setId === null) throw new ConfigError('a crawl-set-chunk job names its set');
  const root = runsRootOf(cfg.outDir);
  const manifest = readCrawlSetManifest(root, job.setId);
  // SEC MOD-5: the job runs only the config its set was created with.
  if (manifest.configPath !== args.configPath) {
    throw new ConfigError(`queued --config ${args.configPath} is not the config crawl set ${manifest.id} was created with (${manifest.configPath || 'none recorded'})`);
  }
  if (manifest.mode !== args.mode) throw new ConfigError(`crawl set ${manifest.id} is mode ${manifest.mode}, the job --mode ${args.mode}`);
  if (manifest.target !== cfg.target || manifest.role !== cfg.role.name) throw new ConfigError(`crawl set ${manifest.id} is for ${manifest.target}/${manifest.role}, not ${cfg.target}/${cfg.role.name}`);
  return { args, cfg, manifest, runsRoot: root };
}

export const crawlSetChunkHandler: QueueHandler = {
  kind: 'crawl-set-chunk',
  prepare(job) {
    const p = prepareCrawlSetChunk(job);
    return { runsRoot: p.runsRoot, minFreeBytes: p.cfg.queue.minFreeBytes, politeness: p.cfg.politeness, data: p };
  },
  async run(job, ctx) {
    const { args, cfg, manifest } = ctx.prepared.data as ChunkPrep;
    const member = nextMember(manifest, ctx.status.member);
    if (member === null) {
      ctx.log('every member is finished; nothing to run');
      return { ...ctx.status, state: 'done', error: null };
    }
    const root = ctx.runsRoot;
    let status = ctx.status;
    const m = manifest.members.find((x) => x.viewportName === member)!;
    const vp = manifest.viewports.find((v) => v.name === member)!;
    const before = memberCheckpoint(root, m.snapshotId);
    const cpSecBefore = before?.graph?.snapshot?.stats?.checkpointSec ?? 0;
    const completedBefore = before?.chunk?.completed ?? 0;
    // Review F1: the cycles that ran a chunk. A job file from before chunksRun counts every cycle so far
    // (as maxChunks did then); from its first wait or chunk on, the job file carries the count.
    const chunksBefore = status.chunksRun ?? status.cycle;

    // D16: a signed-in role's session file must be fresh before anything loads the target signed in
    // (the version probe below reads the start page with it). Signed in again here, under the crawl
    // lock this cycle holds: never a hang (role.signIn.totalTimeoutMs), never a crawl signed out. A
    // refusal fails the job at once; any other failure (crawl follow-ups, review B-2: a network error,
    // a timeout, the app unreachable) runs no chunk and is tried again after a back-off, as an app
    // version that cannot be read is, failing only after queue.appVersionUnknownLimitSec of it.
    const due = signInDue(cfg);
    if (due !== null) {
      // Review of the hang fix (point 6): a stop that is already due never starts a sign-in, and one that
      // comes during it ends it at once (SignInStopped); the job then goes back to the queue, as for any
      // stop of the worker, instead of failing. The sign-in's browser leaves the signals to this worker.
      if (ctx.shouldStop()) return { ...status, member };
      const s = signInFor(cfg)!;
      ctx.log(`sign-in: ${due}; signing ${signInName(s)} in again under the held crawl lock`);
      ctx.updateStatus({ member, progress: { phase: 'sign-in', done: 0, total: null } });
      const stop = new AbortController();
      // Not boundedStep: a stop aborts the sign-in and then waits for it to end (SignInStopped, after its
      // bounded cleanup closed or killed its browser), so no sign-in browser outlives this cycle's lock.
      const poll = setInterval(() => { if (ctx.shouldStop()) stop.abort(); }, STOP_POLL_MS);
      /** The sign-in browser's main process, as the sign-in reports it (review B-4). */
      const pids: number[] = [];
      let closeProbe: (() => Promise<void>) | undefined;
      try {
        // Review finding 4: bounded here too, while this cycle holds the crawl lock (the sign-in bounds
        // itself by role.signIn.totalTimeoutMs; the margin covers its bounded cleanup).
        if (ctx.shouldStop()) return { ...status, member };
        const signingIn = ctx.signIn(cfg, {
          log: ctx.log, signal: stop.signal, handleSignals: false,
          onBrowserPid: (pid) => pids.push(pid),
          onBrowserCleanup: (close) => { closeProbe = close; },
        });
        const r = await withTimeout(signingIn, s.totalTimeoutMs + ctx.signInMarginMs, SIGN_IN_TIMED_OUT);
        if (r === SIGN_IN_TIMED_OUT) {
          // Review B-4: the sign-in's own cleanup is that late already. Aborted, it gets a short while
          // to end; then its browser is killed by its pid here, before this cycle releases the lock.
          stop.abort();
          const ended = await withTimeout(signingIn.then(() => true, () => true), ctx.signInCleanupWaitMs, false);
          if (!ended) {
            for (const pid of pids) {
              const gone = await killBrowserProcess(pid);
              ctx.log(`sign-in: it did not end ${Math.round(ctx.signInCleanupWaitMs / 1000)} s after it was aborted; its browser process ${pid} was killed${gone ? ' and is gone' : ', but is still there'}`);
            }
            if (pids.length === 0) ctx.log(`sign-in: it did not end ${Math.round(ctx.signInCleanupWaitMs / 1000)} s after it was aborted, and it reported no browser process to kill`);
            // Review round 2 (N3): the cleanup is waited for, but never for good.
            if (closeProbe) await awaitTeardown(closeProbe(), pids, ctx.log, ctx.signInTeardownWaitMs);
          }
          throw new Error(`the sign-in did not end within role.signIn.totalTimeoutMs (${s.totalTimeoutMs} ms) and a ${Math.round(ctx.signInMarginMs / 1000)} s margin`);
        }
      } catch (e) {
        if (ctx.shouldStop() || e instanceof SignInStopped) {
          ctx.log(`sign-in: stopped (${redactAuthText((e as Error).message).split('\n')[0]}); the job goes back to the queue`);
          return { ...status, member };
        }
        const why = redactAuthText((e as Error).message).split('\n')[0];
        if (signInRefused(e)) {
          const message = `sign-in before the chunk failed: ${why}`;
          ctx.log(`${message}; job failed`);
          return { ...status, member, state: 'failed', exitCode: 1, error: { code: 'invalid-config', message }, backoff: null, waitingFor: null };
        }
        // Review B-2: not a refusal. No chunk runs on a missing or old session; the job waits and tries again.
        const b = status.backoff;
        const tries = (b?.signInWaits ?? 0) + 1;
        const since = b?.signInWaitSince ?? new Date().toISOString();
        const elapsedMs = Math.max(0, Date.now() - Date.parse(since));
        const limitSec = cfg.queue.appVersionUnknownLimitSec;
        const { signInWaits: _t, signInWaitSince: _ts, waitingFor: _wf, ...keep } = b ?? { stalls: 0, notBefore: '' };
        if (elapsedMs >= limitSec * 1000) {
          const message = `sign-in before the chunk failed ${tries} times in a row since ${since} (${durationText(elapsedMs)}; queue.appVersionUnknownLimitSec is ${limitSec}), so the next chunk did not run. Last: ${why}`;
          ctx.log(`${message}; job failed`);
          return { ...status, member: status.member, state: 'failed', exitCode: 1, error: { code: 'sign-in-failed', message }, backoff: { ...keep, stalls: keep.stalls ?? 0, signInWaits: tries, signInWaitSince: since, notBefore: new Date().toISOString() }, waitingFor: null };
        }
        const wait = backoffMs(tries, ctx.stallBackoffMs, ctx.versionBackoffCapMs);
        const notBefore = new Date(Date.now() + wait).toISOString();
        ctx.log(`sign-in before the chunk failed (${why}); not a refusal: chunk not run; trying again in ${durationText(wait)}, at ${notBefore} (try ${tries} in a row, failing for ${durationText(elapsedMs)} of the ${durationText(limitSec * 1000)} limit)`);
        return {
          ...status, member: status.member, state: 'queued', error: null, exitCode: null,
          backoff: { ...keep, stalls: keep.stalls ?? 0, signInWaits: tries, signInWaitSince: since, notBefore },
          waitingFor: { reason: 'sign-in', since, member, notBefore }, chunksRun: chunksBefore,
        };
      } finally {
        clearInterval(poll);
      }
      if (status.backoff?.signInWaits !== undefined) {
        const { signInWaits: n, signInWaitSince: _s, ...rest } = status.backoff;
        status = { ...status, backoff: rest.stalls > 0 || rest.loadWaits || rest.versionWaits ? rest : null, waitingFor: null };
        ctx.updateStatus({ backoff: status.backoff, waitingFor: null });
        ctx.log(`sign-in: worked after ${n} failed tr${n === 1 ? 'y' : 'ies'} in a row`);
      }
      // Hang-fix rebase: remembered in the job until a chunk runs on this session, so a cycle that backs
      // off before its chunk (an app version that cannot be read) does not make the session look used.
      status = { ...status, signInUnused: new Date().toISOString() };
      ctx.updateStatus({ signInUnused: status.signInUnused });
      ctx.log(`sign-in: ${signInName(s)} signed in; storageState written`);
    }
    // After the sign-in too (review round 1, finding 3): a cancel written during it runs no probe or chunk.
    if (ctx.shouldStop()) return { ...status, member };

    // t-031: the app version this chunk will see, against the member's previous chunk.
    const record: AppVersionRecord = structuredClone(status.appVersion ?? { members: {}, change: null });
    let seen: string | null = null;
    /** Why the version could not be read (the probe failed or was cut), or null: it was read (null then means the page reports none). */
    let unread: string | null = null;
    let refusedStart: ProbeRefusedError | null = null;
    /** Review round 2 (N1): the probe was refused because robots.txt cannot be read for now. */
    let robotsOutage = false;
    try {
      seen = await ctx.detectAppVersion(cfg, vp, ctx.log);
    } catch (e) {
      unread = (e as Error).message.split('\n')[0];
      ctx.log(`app version of ${member}: not read (${unread})`);
      // Crawl follow-ups (review F2): robots.txt disallows the start page, a redirect from it is refused,
      // or the config excludes it. That is no outage: waiting would only report it hours later.
      if (e instanceof ProbeRefusedError && e.kind !== 'unreachable') refusedStart = e;
      robotsOutage = e instanceof ProbeRefusedError && e.temporaryRobots;
    }
    // A cancel, a signal or a disk floor that arrived during the probe: nothing more is decided here.
    if (ctx.shouldStop()) return { ...status, member, appVersion: record };
    if (refusedStart !== null) {
      // The code a member that stopped on it would give (memberRefusal): the target or the config must change.
      const message = `the start page of member ${member} was refused: ${refusedStart.message}`;
      ctx.log(`${message}; no chunk ran; job failed`);
      return { ...status, member, appVersion: record, state: 'failed', exitCode: 1, error: { code: 'invalid-config', message }, backoff: null, waitingFor: null };
    }
    const prev = Object.hasOwn(record.members, member) ? record.members[member]
      : args.appVersion === undefined ? before?.graph?.snapshot?.appVersion ?? null : null;
    ctx.log(`cycle ${status.cycle} member ${member}: app version ${seen ?? 'unknown'}${prev !== null && prev !== undefined ? ` (previous chunk: ${prev})` : ''}`);
    // Review round 2 (N2, and the planner's ruling on N7): the chunk needs the version under 'refuse'
    // once a previous chunk recorded one (an unknown version is never taken as unchanged), and on the
    // member's first chunk in either mode (a start page that cannot be read now is the page that chunk
    // would start from). Then a version that could not be read runs no chunk: the job waits on a counter
    // of its own, never a stall (a late `load`, a short outage or a deploy window is not "no progress"),
    // with a capped backoff, and fails only after queue.appVersionUnknownLimitSec of it.
    const firstChunk = (before?.graph?.states?.length ?? 0) === 0;
    const refuseGate = prev != null && cfg.queue.appVersionChange === 'refuse';
    const backoffBefore = status.backoff;
    /**
     * A cycle that runs no chunk, or whose chunk loaded nothing, because the start page or robots.txt
     * cannot be read for now: it waits on the version counter and fails after queue.appVersionUnknownLimitSec.
     */
    const unreadableWait = (last: string, text: { failed: (spent: string) => string; waiting: string }): JobStatus => {
      const b = backoffBefore;
      const waits = (b?.versionWaits ?? 0) + 1;
      const since = b?.versionWaitSince ?? new Date().toISOString();
      const elapsedMs = Math.max(0, Date.now() - Date.parse(since));
      const limitSec = cfg.queue.appVersionUnknownLimitSec;
      const keep = { stalls: b?.stalls ?? 0, ...(b?.loadWaits ? { loadWaits: b.loadWaits } : {}), ...(b?.loadWaitSince ? { loadWaitSince: b.loadWaitSince } : {}) };
      if (elapsedMs >= limitSec * 1000) {
        const message = `${text.failed(`${durationText(elapsedMs)} (${waits} readings in a row since ${since}; queue.appVersionUnknownLimitSec is ${limitSec})`)}. Last reading: ${last}`;
        ctx.log(`${message}; job failed`);
        // Review F3: its own code, so an outage is told from a bug.
        return { ...status, member: status.member, appVersion: record, state: 'failed', exitCode: 1, error: { code: 'app-unreachable', message }, backoff: { ...keep, versionWaits: waits, versionWaitSince: since, notBefore: new Date().toISOString() }, waitingFor: null };
      }
      const wait = backoffMs(waits, ctx.stallBackoffMs, ctx.versionBackoffCapMs);
      const notBefore = new Date(Date.now() + wait).toISOString();
      ctx.log(`${text.waiting}; waiting ${durationText(wait)}, next reading at ${notBefore} (reading ${waits} in a row, unreadable for ${durationText(elapsedMs)} of the ${durationText(limitSec * 1000)} limit)`);
      return {
        ...status, member: status.member, appVersion: record, state: 'queued', error: null, exitCode: null,
        backoff: { ...keep, versionWaits: waits, versionWaitSince: since, notBefore },
        waitingFor: { reason: 'version', since, member, notBefore }, chunksRun: chunksBefore,
      };
    };
    // Review round 2 (N1): a robots.txt that cannot be read for now waits whatever the chunk needs: run
    // now, the chunk would judge every pending URL by the fail-closed policy.
    if (unread !== null && (refuseGate || firstChunk || robotsOutage)) {
      const needs = refuseGate ? 'queue.appVersionChange is "refuse"' : firstChunk ? "it is the member's first chunk" : 'robots.txt cannot be read for now';
      return unreadableWait(unread, {
        failed: (spent) => `start page unreadable: the app version of member ${member} could not be read for ${spent}; ${needs}, so no chunk ran`,
        waiting: `app version of member ${member} could not be read (${unread}); ${needs}: chunk not run`,
      });
    }
    // A chunk runs: a run of unknown versions is over (a reading that worked, or one this chunk does not need).
    if (status.backoff?.versionWaits !== undefined) {
      const { versionWaits: _w, versionWaitSince: _s, waitingFor: _f, ...rest } = status.backoff;
      status = { ...status, backoff: rest.stalls > 0 || rest.loadWaits ? rest : null, waitingFor: null };
      ctx.updateStatus({ backoff: status.backoff, waitingFor: null });
      ctx.log(`app version of member ${member}: read again after ${_w} failed reading${_w === 1 ? '' : 's'} in a row`);
    }
    record.members[member] = seen ?? prev ?? null;
    if (seen !== null && prev != null && seen !== prev) {
      const refused = cfg.queue.appVersionChange === 'refuse';
      record.change = { member, from: prev, to: seen, cycle: status.cycle, refused };
      const msg = `app version of member ${member} changed between chunks (${prev} -> ${seen})`;
      if (refused) {
        ctx.log(`${msg}; queue.appVersionChange is "refuse": chunk not run`);
        return { ...status, member, appVersion: record, state: 'failed', error: { code: 'stale-graph', message: `${msg}; queue.appVersionChange is "refuse"` } };
      }
      ctx.log(`warning: ${msg}; the snapshot now mixes two builds`);
    }
    ctx.updateStatus({ member, appVersion: record, progress: { phase: 'crawl', done: 0, total: args.chunkMaxNewStates } });
    // A cancel, a signal or a disk floor that arrived during the probe: no browser is started for the member.
    if (ctx.shouldStop()) return { ...status, member, appVersion: record };
    // D16: this chunk is the first on a session signed in for it (in this cycle, or in an earlier one
    // that ran no chunk); from here on the session counts as used.
    const unusedSince = status.signInUnused;
    const freshSignIn = unusedSince != null;
    if (freshSignIn) {
      status = { ...status, signInUnused: null };
      ctx.updateStatus({ signInUnused: null });
    }
    // Review F1: this cycle runs a chunk (a cycle that only waited is not counted against
    // repeat.maxChunks; chunksBefore above).

    // Progress and the disk floor come from a structured signal: the state count the member's
    // checkpoint records (totals.states), read every ctx.progressMs once its run directory is known.
    const statesBefore = before?.graph?.states?.length ?? 0;
    let runDir: string | null = m.snapshotId !== null ? confine(root, m.snapshotId) : null;
    let polled = statesBefore;
    let checkedAt = statesBefore;
    /** Load samples taken during the session, and how many were above maxLoadAvg (the crawler then pauses). */
    let loadSamples = 0;
    let loadOver = 0;
    const poll = (): void => {
      if (cfg.politeness.maxLoadAvg) {
        loadSamples++;
        if (ctx.load() > cfg.politeness.maxLoadAvg) loadOver++;
      }
      if (runDir === null) return;
      const n = checkpointStateCount(runDir);
      if (n === null || n === polled) return;
      polled = n;
      if (Math.floor((n - statesBefore) / ctx.diskCheckEvery) > Math.floor((checkedAt - statesBefore) / ctx.diskCheckEvery)) {
        checkedAt = n;
        ctx.checkDisk();
      }
      ctx.updateStatus({ progress: { phase: 'crawl', done: n - statesBefore, total: args.chunkMaxNewStates, states: n } });
    };
    const poller = setInterval(() => {
      try {
        poll();
      } catch {
        // a checkpoint mid-rename: the next poll reads it
      }
    }, ctx.progressMs);
    poller.unref?.();
    let after: { checkpointSec: number; elapsedSec: number; states: number; status: string; stopReason: string | null; endedAt: number } | null = null;
    /** t-044: app version changes the member's session saw (snapshot.appVersionChanges beyond those it had before). */
    const changesBefore = before?.graph?.snapshot?.appVersionChanges?.length ?? 0;
    let midChunk: AppVersionChange[] = [];
    /** The member's graph at the end of its session (review F5: the cycle's summary line). */
    let doneGraph: Graph | null = null;
    let out: CrawlSetManifest;
    const t0 = Date.now();
    try {
      out = await runCrawlSet({
        // flowsFirst comes from the job's stored argv on every cycle, so a member's checkpoint (phase
        // set or null) always resumes with the flag it was started with (assertCheckpointMode).
        config: cfg, viewports: [], mode: args.mode, flowsFirst: args.flowsFirst,
        resumeSetId: manifest.id, member,
        // crawl-mode-full carryover: the job's caps go with every chunk (only the mode is in the checkpoint).
        sessionLimitSec: args.sessionLimitSec, totals: args.totals, chunkMaxNewStates: args.chunkMaxNewStates,
        configPath: args.configPath, appVersion: args.appVersion,
        // t-044: the session compares the versions it sees with the one this chunk was admitted on.
        expectedAppVersion: seen,
        lockHeld: ctx.lock, log: ctx.log,
        onCrawler: (c) => ctx.crawler(c),
        onMemberRunDir: (_name, dir) => {
          runDir = dir;
        },
        onMemberDone: (_m, r) => {
          const s = r.graph.snapshot;
          after = { checkpointSec: s.stats.checkpointSec, elapsedSec: s.stats.elapsedSec, states: r.graph.states.length, status: s.status, stopReason: s.stopReason ?? null, endedAt: Date.now() };
          midChunk = (s.appVersionChanges ?? []).slice(changesBefore);
          doneGraph = r.graph;
        },
      }, {
        // runCrawlSet never acquires when handed lockHeld (R22); if it ever tried, this fails loudly.
        acquireLockHandle: () => {
          throw new LockError('runCrawlSet tried to acquire the crawl lock while the worker holds it (R22)');
        },
        ...ctx.deps,
      });
    } finally {
      clearInterval(poller);
    }
    const done = out.members.find((x) => x.viewportName === member)!;
    const cp = memberCheckpoint(root, done.snapshotId);
    const wallSec = (Date.now() - t0) / 1000;
    const a = after as { checkpointSec: number; elapsedSec: number; states: number; status: string; stopReason: string | null; endedAt: number } | null;
    const checkpointSec = a ? round3(a.checkpointSec - cpSecBefore) : null;
    const completedAfter = cp?.chunk?.completed ?? completedBefore;
    const statesAfter = a?.states ?? statesBefore;
    ctx.log(`member ${member}: ${done.status}${a?.stopReason ? ` (${a.stopReason})` : ''}; states ${statesBefore} -> ${statesAfter}; chunk.completed ${completedBefore} -> ${completedAfter}`);
    // t-044: a change during the session is the member's latest version and the job's last change.
    for (const c of midChunk) {
      // Under refuse nothing of the new build was recorded: the member keeps the version it recorded on,
      // and the change (with its refused version) is in record.change.
      if (c.action !== 'refuse') record.members[member] = c.to;
      record.change = { member, from: c.from, to: c.to, cycle: status.cycle, refused: c.action === 'refuse' };
      const where = `after ${c.confirmedStates} confirmed state${c.confirmedStates === 1 ? '' : 's'}${c.suspectStates.length > 0 ? `, ${c.suspectStates.length} unconfirmed (snapshot.appVersionChanges)` : ''}`;
      ctx.log(c.action === 'refuse'
        ? `app version of member ${member} changed during the chunk (${c.from} -> ${c.to}, ${where}); queue.appVersionChange is "refuse": the session ended there`
        : `warning: app version of member ${member} changed during the chunk (${c.from} -> ${c.to}, ${where}); the snapshot now mixes two builds`);
    }
    const progress = { phase: 'crawl', done: statesAfter - statesBefore, total: args.chunkMaxNewStates, states: statesAfter, ...(cp ? { frontier: cp.frontier?.entries?.length ?? undefined } : {}) };
    const common: Pick<JobStatus, 'member' | 'lastRunDir' | 'checkpointSec' | 'appVersion' | 'progress' | 'waitingFor' | 'unverifiedStops'> & { chunksRun: number } = {
      member, lastRunDir: done.runDir, checkpointSec, appVersion: record, progress: JSON.parse(JSON.stringify(progress)) as JobStatus['progress'],
      chunksRun: chunksBefore + 1, waitingFor: null,
    };
    // Review F5: what the member has without an image, its page timeouts and the session's paused time, in the job log.
    const g = doneGraph as Graph | null;
    if (g !== null) {
      const paused = sessionPausedSec(cp, a?.endedAt ?? null);
      ctx.log(`member ${member}: ${captureSummary(g, { screenshots: cfg.screenshots.enabled, pausedSec: paused === null ? null : Math.max(0, paused) })}`);
    }
    // The worker's own stops (cancel, disk floor, signal) are settled by the worker.
    if (ctx.stopReason() !== null) return { ...status, ...common };
    // Review round 2 (N1): the session's own robots.txt fetch failed for now (after the probe's worked):
    // it loaded no page and left the snapshot resumable. A wait, not a chunk, a stall or a refusal.
    if (done.status === 'interrupted' && /^robots unavailable:/.test(a?.stopReason ?? '')) {
      const why = a!.stopReason!;
      const waited = unreadableWait(why, {
        failed: (spent) => `robots.txt unreadable: member ${member} could not be resumed for ${spent}`,
        waiting: `member ${member}: ${why}; the session loaded no page`,
      });
      return { ...waited, ...common, waitingFor: waited.waitingFor, chunksRun: chunksBefore, ...(freshSignIn ? { signInUnused: unusedSince } : {}) };
    }
    // A member that stopped for any reason but the end of its session (robots.txt refused the start URL
    // or its Crawl-delay is over the cap, a start redirect was blocked, ...) will stop the same way next
    // cycle: the job fails, as a manual crawl does (cli.ts `refused`), instead of looping.
    // D16: the member's session found itself signed out. Right after a fresh sign-in that is a failure
    // (it would only happen again); otherwise the stale session file is removed, so the next cycle signs
    // in again first, and the job goes on.
    const signedOut = done.status === 'interrupted' && /^signed out:/.test(a?.stopReason ?? '');
    // Review B-1: "signed out: unverified:" (the guard could not check a page: Clerk loading slowly on a
    // busy host, a read that failed) can be transient; a real sign-out (Clerk loaded, no user) is not.
    const unverified = signedOut && /^signed out: unverified:/.test(a!.stopReason!);
    const unverifiedStops = unverified ? (status.unverifiedStops ?? 0) + 1 : 0;
    if (unverifiedStops > 0 || status.unverifiedStops) common.unverifiedStops = unverifiedStops;
    if (signedOut) {
      // Right after a fresh sign-in (in this cycle, or one that ran no chunk since: signInUnused, across
      // version waits too), a real sign-out fails the job: it would only happen again. So does a second
      // unverified stop in a row. A first unverified one signs in again once and goes on.
      if (freshSignIn && (!unverified || unverifiedStops >= 2)) {
        const message = unverified
          ? `member ${member} was stopped unverified ${unverifiedStops} times in a row, the last in a chunk that began with a fresh sign-in (${a!.stopReason})`
          : `member ${member} was signed out in a chunk that began with a fresh sign-in (${a!.stopReason})`;
        ctx.log(`${message}; job failed`);
        return { ...status, ...common, state: 'failed', exitCode: 1, error: { code: 'internal', message }, backoff: null };
      }
      // Review finding 8: with no further cycle to sign in again (--repeat once, or the last of
      // maxChunks), the job must not end done: what it crawled stopped signed out or unverified.
      const again = job.repeat.until === 'frontier-empty' && (job.repeat.maxChunks === null || common.chunksRun < job.repeat.maxChunks);
      if (!again) {
        const message = `member ${member} stopped signed out or unverified (${a!.stopReason}), and the job runs no further cycle to sign in again`;
        ctx.log(`${message}; job failed`);
        const ss = cfg.role.storageState;
        if (ss && ss.startsWith(joinPath(ariadneHome(), 'auth') + sep)) rmSync(ss, { force: true });
        return { ...status, ...common, state: 'failed', exitCode: 1, error: { code: 'internal', message }, backoff: null };
      }
      const ss = cfg.role.storageState;
      if (ss && ss.startsWith(joinPath(ariadneHome(), 'auth') + sep)) rmSync(ss, { force: true });
      ctx.log(freshSignIn
        ? `member ${member} was stopped unverified in a chunk that began with a fresh sign-in (${a!.stopReason}); the next cycle signs in again first, once: a second unverified stop in a row fails the job`
        : `member ${member} was signed out (${a!.stopReason}); the next cycle signs in again first`);
    }
    const refusal = memberRefusal(done.status, a?.stopReason ?? null);
    if (refusal !== null) {
      ctx.log(`member ${member} stopped (${refusal.code}): ${refusal.message}; job failed`);
      return { ...status, ...common, state: 'failed', exitCode: 1, error: refusal, backoff: null };
    }
    const allFinished = out.members.every((x) => memberFinished(x.status));
    // Review F1 (round 1, finding 1): repeat.maxChunks counts the cycles that ran a chunk (a cycle
    // that only waited is not one). Classify load-only cycles BEFORE applying the chunk cap so a
    // load-only cycle never consumes the last chunk slot (e.g. --max-chunks 1).
    const underMax = (n: number): boolean => job.repeat.maxChunks === null || n < job.repeat.maxChunks;
    const repeating = job.repeat.until === 'frontier-empty' && !allFinished;
    // No progress: no state added and no chunk completed.
    const stalled = statesAfter <= statesBefore && completedAfter <= completedBefore;
    if (stalled && repeating && underMax(chunksBefore)) {
      // Held up by the host, not by the target, when either signal says so (they are OR-ed: a missing
      // or weak one never turns a load wait into a stall):
      // - the crawler's own pause time: the session's wall time (CheckpointV2.chunk.startedAt to the
      //   member's end) minus its crawl time (chunk.usage.timeSec, which excludes host-load pauses)
      //   is at least half the session limit, or half the session's wall time. Measured against the
      //   session limit, a slow browser launch or close on a busy host (crawl time) cannot hide a
      //   session that waited out its limit for the load;
      // - the worker's samples: the load over maxLoadAvg in at least half of those taken (none taken
      //   is unknown, never evidence against).
      // That backs off (capped) and does not count as a stall; only LOAD_WAIT_LIMIT_MS of such cycles
      // in a row fails the job.
      const pausedSec = sessionPausedSec(cp, a?.endedAt ?? null);
      const limitSec = args.sessionLimitSec ?? Number.POSITIVE_INFINITY;
      const sessionWallSec = cp?.chunk?.startedAt && a ? (a.endedAt - Date.parse(cp.chunk.startedAt)) / 1000 : wallSec;
      const loadPaused = heldUpByLoad({ pausedSec, sessionLimitSec: limitSec, sessionWallSec, samples: loadSamples, over: loadOver });
      ctx.log(`no progress this cycle; host load: crawler paused ${pausedSec === null ? 'unknown' : `${pausedSec.toFixed(1)} s`} of a ${limitSec} s session, load over maxLoadAvg in ${loadOver} of ${loadSamples} samples`);
      if (loadPaused) {
        const loadWaits = (status.backoff?.loadWaits ?? 0) + 1;
        const since = status.backoff?.loadWaitSince ?? new Date().toISOString();
        if (Date.now() - Date.parse(since) >= ctx.loadWaitLimitMs) {
          const message = `no progress under sustained load: ${loadWaits} cycles since ${since} waited for the host load (maxLoadAvg ${cfg.politeness.maxLoadAvg}) without a new state or a completed chunk`;
          ctx.log(`${message}; job failed`);
          return { ...status, ...common, chunksRun: chunksBefore, state: 'failed', exitCode: 1, error: { code: 'internal', message }, backoff: { stalls: status.backoff?.stalls ?? 0, loadWaits, loadWaitSince: since, notBefore: new Date().toISOString() } };
        }
        const wait = backoffMs(loadWaits, ctx.stallBackoffMs, ctx.loadBackoffCapMs);
        const notBefore = new Date(Date.now() + wait).toISOString();
        ctx.log(`no progress: the session waited for the host load (maxLoadAvg ${cfg.politeness.maxLoadAvg}); not counted as a stall or against repeat.maxChunks, next cycle in ${Math.round(wait / 1000)} s`);
        // Review F1 and F4: a session spent waiting for the host load is a wait, not a chunk.
        return {
          ...status, ...common, chunksRun: chunksBefore, waitingFor: { reason: 'load', since, member, notBefore },
          state: 'queued', error: null, exitCode: null, backoff: { stalls: status.backoff?.stalls ?? 0, loadWaits, loadWaitSince: since, notBefore },
        };
      }
      if (underMax(common.chunksRun)) {
        // The host let it work and still nothing: one state that cannot be explored within the session.
        const stalls = (status.backoff?.stalls ?? 0) + 1;
        if (stalls >= MAX_STALLS) {
          const message = `no progress in ${stalls} consecutive cycles: no new state and no completed chunk within the session limit of ${args.sessionLimitSec ?? '(none)'} s, with the host load below maxLoadAvg; a single state of member ${member} likely takes longer than --session-limit to explore (raise --session-limit)`;
          ctx.log(`${message}; job failed`);
          return { ...status, ...common, state: 'failed', exitCode: 1, error: { code: 'internal', message }, backoff: { stalls, notBefore: new Date().toISOString() } };
        }
        const wait = backoffMs(stalls, ctx.stallBackoffMs);
        const keep = status.backoff?.loadWaitSince ? { loadWaitSince: status.backoff.loadWaitSince } : {};
        return { ...status, ...common, state: 'queued', error: null, exitCode: null, backoff: { stalls, notBefore: new Date(Date.now() + wait).toISOString(), loadWaits: status.backoff?.loadWaits ?? 0, ...keep } };
      }
    }
    const more = repeating && underMax(common.chunksRun);
    if (!more && !allFinished && job.repeat.until === 'frontier-empty') {
      // Review F1: say why a job with work left ends done.
      const waits = status.cycle + 1 - common.chunksRun;
      ctx.log(`repeat.maxChunks ${job.repeat.maxChunks} reached after ${common.chunksRun} chunks in ${status.cycle + 1} cycles (${waits} of them only waited); members not finished: ${out.members.filter((x) => !memberFinished(x.status)).map((x) => x.viewportName).join(', ')}`);
    }
    return { ...status, ...common, state: more ? 'queued' : 'done', error: null, exitCode: more ? null : 0, backoff: null };
  },
};

/**
 * Crawl follow-ups (review B-2): a sign-in failure that must not be tried again: a refusal (not a
 * development instance, not a test address, a key that is not the app's, a setup step off the origin:
 * AuthRefused, or the sign-in's error marked `refused`) or a config error. Anything else (a network
 * error, a timeout, the app unreachable) may pass, and the job waits and tries again.
 */
export function signInRefused(e: unknown): boolean {
  return e instanceof AuthRefused
    || e instanceof ConfigError
    || (e instanceof ProbeRefusedError && e.kind !== 'unreachable')
    || (e as { refused?: boolean } | null)?.refused === true;
}

/** A duration for a log line: `45 s`, `12 min`, `3.5 h`. */
function durationText(ms: number): string {
  const sec = ms / 1000;
  if (sec < 120) return `${Math.round(sec)} s`;
  if (sec < 7200) return `${Math.round(sec / 60)} min`;
  return `${Math.round(sec / 360) / 10} h`;
}

/**
 * Whether a cycle without progress was held up by the host load rather than the target. Either signal
 * suffices: the crawler paused (pausedSec) for at least half the session limit or half the session's
 * wall time, or the worker saw the load over maxLoadAvg in at least half of its samples. A missing
 * signal (pausedSec null, no samples) is unknown and never counts against the load.
 */
export function heldUpByLoad(o: { pausedSec: number | null; sessionLimitSec: number; sessionWallSec: number; samples: number; over: number }): boolean {
  const p = o.pausedSec;
  // The crawler's own pause time is authoritative when known: a stuck state never pauses inside itself, so
  // busy-host samples must not excuse it (it then fails after MAX_STALLS). The samples decide only when the
  // pause time is unknown; with neither signal the cycle counts as a stall.
  if (p !== null) return p > 0 && (p >= o.sessionLimitSec / 2 || p >= o.sessionWallSec / 2);
  return o.samples > 0 && o.over * 2 >= o.samples;
}

/**
 * Seconds the member's last session spent paused for the host load: its wall time (from
 * CheckpointV2.chunk.startedAt to `endedAt`) minus its crawl time (chunk.usage.timeSec, which excludes
 * the pauses). Null when the checkpoint or the end time is missing.
 */
export function sessionPausedSec(cp: Pick<Checkpoint, 'chunk'> | null, endedAt: number | null): number | null {
  const started = cp?.chunk?.startedAt ? Date.parse(cp.chunk.startedAt) : Number.NaN;
  const crawl = cp?.chunk?.usage?.timeSec;
  if (endedAt === null || !Number.isFinite(started) || typeof crawl !== 'number' || !Number.isFinite(crawl)) return null;
  return (endedAt - started) / 1000 - crawl;
}

/**
 * Why a member that ran must not be run again, or null: it ended interrupted for a reason other than
 * the end of its session (the session limit or the chunk state cap, which the crawler records as
 * "session limit ..." / "chunk states ..."). robots.txt and blocked starts are 'invalid-config' (the
 * target or config must change); an app version change during the session under
 * queue.appVersionChange 'refuse' is 'stale-graph' (t-044); anything else is 'internal' (page timeouts
 * in a row, t-042, among them).
 */
export function memberRefusal(status: string, stopReason: string | null): { code: JobErrorCode; message: string } | null {
  if (status !== 'interrupted') return null;
  const why = stopReason ?? '';
  if (/^(session limit|chunk states) /.test(why)) return null;
  // D16: signed out mid-session is resumable (the worker signs in again first); the org guard is not.
  if (/^signed out:/.test(why)) return null;
  // Crawl follow-ups (review A-1): a step cut by the process being paused says nothing about the target.
  if (/^host paused:/.test(why)) return null;
  // t-044: the build changed during the session under queue.appVersionChange 'refuse'.
  if (/^app version changed /.test(why)) return { code: 'stale-graph', message: why };
  const userMustFix = /^(robots|blocked):/.test(why) || /Crawl-delay \S+ exceeds cap/.test(why);
  return { code: userMustFix ? 'invalid-config' : 'internal', message: why || 'the member stopped without a reason' };
}

/**
 * The state count a run directory's checkpoint records (CheckpointV2.totals.states), read from the end
 * of the file (the crawler writes `totals` after the graph, frontier and chunk), or null.
 */
export function checkpointStateCount(runDir: string): number | null {
  let fd: number;
  try {
    fd = openSync(join(runDir, 'checkpoint.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const size = fstatSync(fd).size;
    // The last 64 KiB, then the last 1 MiB, hold totals unless walkthroughs (written after it) grew.
    for (const want of [64 * 1024, 1024 * 1024]) {
      const len = Math.min(size, want);
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, size - len);
      const all = [...buf.toString('utf8').matchAll(/"totals":\{"states":(\d+)/g)];
      if (all.length > 0) return Number(all.at(-1)![1]);
      if (len === size) break;
    }
    // Then the whole file, parsed: the progress and disk-floor checks never stop silently.
    const full = Buffer.alloc(size);
    readSync(fd, full, 0, size, 0);
    const n = (JSON.parse(full.toString('utf8')) as { totals?: { states?: unknown } }).totals?.states;
    return Number.isSafeInteger(n) ? (n as number) : null;
  } finally {
    closeSync(fd);
  }
}

registerHandler(crawlSetChunkHandler);
