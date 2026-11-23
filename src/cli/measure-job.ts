// `ariadne measure --background` and `ariadne measure --job=<id>` (ui-measure-action, C9).
//
// --background registers a JobStatus of kind 'measure' in ARIADNE_HOME/jobs (no queue, and never the
// crawl lock: D4 amended, only crawls lock), starts a detached worker `measure --job=<jobId> -- <arg>`
// with the same CLI entry and returns {ok: true, jobId} at once. The worker owns the job: it sets
// 'running', heartbeats, reports progress per state ({phase: 'measure', done, total}, total = members
// x states), honours the cancel sentinel between states and members, and ends 'done', 'failed' or
// 'cancelled'. Scores files are written only at the very end, so a cancelled or failed job leaves the
// previous ones in place.
//
// SEC MOD-7: one active measure job per run or set directory and at most MAX_MEASURE_JOBS at once,
// checked under a short registration lock (jobs/measure-register.lock, not the crawl lock).
// SEC MIN-3: the worker writes its own log, ARIADNE_HOME/jobs/<id>.log, created 0600 and capped at 1 MiB.
// With ARIADNE_CALLER=ui the positional must be a snapshot or crawl set id, resolved under the runs
// root; a path is never taken from the UI.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { ConfigError } from '../config.ts';
import {
  ACTIVE_STATES, CRASH_HEARTBEAT_SEC, cancelRequested, heartbeat, isCrashed, jobLogPath, jobsDir, markCrashed, pidAlive,
  registerJob, updateJob, type CliEnvelope, type JobErrorCode, type JobStatus,
} from '../jobs.ts';
import { crawlSetRefFor, MeasureCancelledError, measureRun, measureSet, type CrawlSetRef, type MeasureOptions } from '../measure/index.ts';
import { ariadneHome, ensurePrivateDir, openPrivateExclusive, PathEscapeError, runsRoot } from '../paths.ts';
import { listJobsIn, loadJobIn } from '../read/queue.ts';
import { isJobId, isSetId, NotFoundError } from '../read/validate.ts';
import { CliError } from './json.ts';

/** SEC MOD-7: at most this many measure jobs are queued or running at once. */
export const MAX_MEASURE_JOBS = 2;
/** SEC MIN-3: a job log never grows past this many bytes; its last line is then LOG_TRUNCATED. */
export const JOB_LOG_MAX_BYTES = 1024 * 1024;
export const LOG_TRUNCATED = 'log truncated';
/** The timer heartbeat, for the moments the worker is not inside measure (C9; the crash rule allows 120 s). */
export const HEARTBEAT_MS = 5_000;
/**
 * Progress and heartbeat are written at most this often from inside the work (MeasureOptions.onTick),
 * and always at the start and the end.
 */
const PROGRESS_WRITE_MS = 500;
/** The id a UI caller may pass (SEC MOD-2): no leading '-' or '.', at most 200 characters, never '..'. */
export const MEASURE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

// ---------- what is measured ----------

/** A run directory or a crawl set; `dir` is the absolute directory, the job's lastRunDir. */
export interface MeasureTarget {
  dir: string;
  set: CrawlSetRef | null;
}

/**
 * The directory `arg` names. A UI caller (ARIADNE_CALLER=ui) passes an id only: a crawl set id is
 * <runs root>/sets/<id>, anything else matching MEASURE_ID_RE is the run directory <runs root>/<id>.
 * Otherwise `arg` is what `measure <arg>` takes (a set directory, a set id or a run directory), and a
 * bare snapshot id that is not a directory here resolves under the runs root. Existence is checked
 * by the job, which fails 'not-found'.
 */
export function measureTargetFor(arg: string, caller: string | undefined): MeasureTarget {
  if (caller === 'ui') {
    if (!MEASURE_ID_RE.test(arg) || arg.includes('..')) throw new CliError('not-found', `Not a snapshot or crawl set id: ${JSON.stringify(arg.slice(0, 80))}`);
    const root = runsRoot();
    if (isSetId(arg)) return { dir: join(root, 'sets', arg), set: { root, setId: arg } };
    return { dir: join(root, arg), set: null };
  }
  const set = crawlSetRefFor(arg);
  if (set !== null) return { dir: join(set.root, 'sets', set.setId), set };
  const abs = resolve(arg);
  if (!isDirectory(abs) && MEASURE_ID_RE.test(arg) && !arg.includes('..') && isDirectory(join(runsRoot(), arg))) {
    return { dir: join(runsRoot(), arg), set: null };
  }
  return { dir: abs, set: null };
}

/**
 * The canonical form of a measured directory, for comparing targets: its real path (symlinks and
 * '..' resolved) when it exists, else the absolute path as written.
 */
export function canonicalDir(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

// ---------- registration (--background) ----------

/** A queued measure job nobody started: its worker never wrote 'running' within the crash window. */
function isStaleQueued(job: JobStatus, now: number): boolean {
  const queued = Date.parse(job.queuedAt);
  return job.state === 'queued' && !pidAlive(job.pid) && (!Number.isFinite(queued) || now - queued > CRASH_HEARTBEAT_SEC * 1000);
}

const REGISTER_LOCK = 'measure-register.lock';
/** A lock whose holder pid cannot be read (it is being written, or the file is damaged) is stale after this. */
const REGISTER_LOCK_STALE_MS = 10_000;
/** Any lock is stale after this, even with a live pid (a reused pid): a holder keeps it for milliseconds. */
const REGISTER_LOCK_MAX_MS = 60_000;
const REGISTER_LOCK_WAIT_MS = 5_000;

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lockPid(path: string): number | null {
  try {
    const pid = Number(readFileSync(path, 'utf8').trim());
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function inodeOf(path: string): number | null {
  try {
    return lstatSync(path).ino;
  } catch {
    return null;
  }
}

/**
 * Takes over the lock at `path` when it is stale: its holder pid is dead, it names no pid and is
 * older than REGISTER_LOCK_STALE_MS, or it is older than REGISTER_LOCK_MAX_MS. The file is first renamed to a unique name, which only one
 * waiter can do; if what was renamed is not the file judged stale (another waiter took that one over
 * and made a fresh lock in between), the fresh lock is linked back (link never replaces a newer one).
 */
function takeOverStale(path: string): void {
  let st;
  try {
    st = lstatSync(path);
  } catch {
    return; // released meanwhile
  }
  const pid = lockPid(path);
  const age = Date.now() - st.mtimeMs;
  const stale = age > REGISTER_LOCK_MAX_MS || (pid === null ? age > REGISTER_LOCK_STALE_MS : !pidAlive(pid));
  if (!stale) return;
  const aside = `${path}.stale-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    renameSync(path, aside);
  } catch {
    return; // another waiter renamed it first
  }
  if (inodeOf(aside) !== st.ino) {
    try {
      linkSync(aside, path);
    } catch {
      // a newer lock exists already; it stays
    }
  }
  rmSync(aside, { force: true });
}

/**
 * Runs `fn` holding ARIADNE_HOME/jobs/measure-register.lock (exclusive create; the file holds the
 * holder's pid). A stale lock is taken over (takeOverStale); a lock is released only while the file
 * is still the one this call created, so a waiter never deletes another's fresh lock.
 */
export function withRegisterLock<T>(fn: () => T): T {
  const path = join(ensurePrivateDir(jobsDir()), REGISTER_LOCK);
  const deadline = Date.now() + REGISTER_LOCK_WAIT_MS;
  for (;;) {
    let fd: number;
    try {
      fd = openPrivateExclusive(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      takeOverStale(path);
      if (Date.now() > deadline) throw new CliError('running', 'Another measure job is being registered; try again');
      sleepSync(50);
      continue;
    }
    let ino: number;
    try {
      writeSync(fd, `${process.pid}\n`);
      ino = fstatSync(fd).ino;
    } finally {
      closeSync(fd);
    }
    try {
      return fn();
    } finally {
      if (inodeOf(path) === ino) rmSync(path, { force: true });
    }
  }
}

export interface MeasureCliResult {
  exit: number;
  env: CliEnvelope<never>;
}

/**
 * `measure <arg> --background`: registers the job and starts its detached worker
 * (`process.execPath <cliEntry> measure [--measure-config=<abs>] --job=<jobId> -- <arg>`, no shell,
 * stdio ignored).
 * Refuses with 'running' (and the active job's id) when a measure job for the same directory is
 * queued or running, or MAX_MEASURE_JOBS are. Ghost jobs (dead pid, stale heartbeat) are marked
 * failed/crashed first, so they never block.
 */
export function startMeasureJob(arg: string, o: { caller: string | undefined; cliEntry: string; measureConfigPath?: string }): MeasureCliResult {
  const target = measureTargetFor(arg, o.caller);
  const job = withRegisterLock(() => {
    const now = Date.now();
    const jobs = listJobsIn(ariadneHome()).map((j) => (isCrashed(j, now) || (j.kind === 'measure' && isStaleQueued(j, now)) ? markCrashed(j) : j));
    const active = jobs.filter((j) => j.kind === 'measure' && ACTIVE_STATES.includes(j.state));
    const dir = canonicalDir(target.dir);
    const same = active.find((j) => j.lastRunDir !== null && canonicalDir(j.lastRunDir) === dir);
    if (same) return { refused: same, message: `A measure job for ${target.dir} is already ${same.state} (${same.id})` };
    if (active.length >= MAX_MEASURE_JOBS) {
      return { refused: active[0], message: `${active.length} measure jobs are already queued or running (limit ${MAX_MEASURE_JOBS})` };
    }
    return registerJob('measure', { lastRunDir: target.dir, member: null, cycle: 0 });
  });
  if ('refused' in job) {
    const refused = job.refused as JobStatus;
    return { exit: 1, env: { ok: false, jobId: refused.id, error: { code: 'running', message: job.message } } };
  }
  try {
    // A --measure-config given here is passed on, made absolute (the worker resolves nothing anew).
    const config = o.measureConfigPath === undefined ? [] : [`--measure-config=${resolve(o.measureConfigPath)}`];
    const child = spawn(process.execPath, [o.cliEntry, 'measure', ...config, `--job=${job.id}`, '--', arg], {
      detached: true, stdio: 'ignore', shell: false, env: process.env,
    });
    child.on('error', () => {});
    child.unref();
  } catch (e) {
    updateJob(job.id, { state: 'failed', finishedAt: new Date().toISOString(), exitCode: 1, error: { code: 'internal', message: `cannot start the measure worker: ${(e as Error).message}` } });
    return { exit: 1, env: { ok: false, jobId: job.id, error: { code: 'internal', message: 'cannot start the measure worker' } } };
  }
  return { exit: 0, env: { ok: true, jobId: job.id } };
}

// ---------- the job log (SEC MIN-3) ----------

/**
 * ARIADNE_HOME/jobs/<id>.log, opened by the worker itself: created 0600 (O_NOFOLLOW, so a symlink
 * planted there is refused) and appended to until JOB_LOG_MAX_BYTES; the line that would cross the
 * cap is replaced by LOG_TRUNCATED and nothing is written after it.
 */
export class JobLog {
  private fd: number | null;
  private size: number;
  private full = false;

  constructor(path: string) {
    this.fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    fchmodSync(this.fd, 0o600);
    this.size = fstatSync(this.fd).size;
  }

  line(text: string): void {
    if (this.fd === null || this.full) return;
    const buf = Buffer.from(`${text.replace(/\n+$/, '')}\n`, 'utf8');
    const tail = Buffer.byteLength(`${LOG_TRUNCATED}\n`);
    if (this.size + buf.length + tail > JOB_LOG_MAX_BYTES) {
      this.full = true;
      if (this.size + tail <= JOB_LOG_MAX_BYTES) this.size += writeSync(this.fd, `${LOG_TRUNCATED}\n`);
      return;
    }
    this.size += writeSync(this.fd, buf);
  }

  close(): void {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
  }
}

// ---------- the worker (--job) ----------

/** The JobErrorCode of a measure failure (design decision: stable codes; the UI maps them, never the message). */
export function measureErrorCode(e: unknown): JobErrorCode {
  if (e instanceof MeasureCancelledError) return 'cancelled';
  if (e instanceof CliError) return e.code;
  if (e instanceof NotFoundError || e instanceof PathEscapeError) return 'not-found';
  if (e instanceof ConfigError) return 'invalid-config';
  return 'internal';
}

/**
 * `measure --job=<jobId> -- <arg>`: runs registered job `jobId`. The job must be a queued measure job
 * whose lastRunDir is the directory `arg` names; a job cancelled while queued is left as it is.
 * Returns the process exit code (0 done or cancelled, 1 otherwise).
 */
export function runMeasureJob(
  jobId: string, arg: string, o: { caller: string | undefined; where?: Pick<MeasureOptions, 'measureConfigPath' | 'configsDir'> },
): number {
  const job = isJobId(jobId) ? loadJobIn(ariadneHome(), jobId) : null;
  if (!job || job.kind !== 'measure') {
    console.error(`No measure job ${JSON.stringify(jobId.slice(0, 80))}`);
    return 1;
  }
  if (job.state !== 'queued') {
    if (job.state !== 'cancelled') console.error(`Measure job ${jobId} is ${job.state}, not queued`);
    return job.state === 'cancelled' ? 0 : 1;
  }
  let log: JobLog | null = null;
  const iso = () => new Date().toISOString();
  let total: number | null = null;
  let done = 0;
  let lastWrite = 0;
  const progress = (): JobStatus['progress'] => ({ phase: 'measure', done, total });
  const write = (patch: Partial<JobStatus>): void => {
    lastWrite = Date.now();
    updateJob(jobId, { heartbeatAt: iso(), ...patch });
  };
  write({ state: 'running', pid: process.pid, startedAt: iso(), progress: progress() });
  const timer = setInterval(() => {
    try {
      heartbeat(jobId);
    } catch {
      // the next progress write retries
    }
  }, HEARTBEAT_MS);
  timer.unref();
  try {
    try {
      log = new JobLog(jobLogPath(jobId));
    } catch (e) {
      // e.g. a symlink planted at jobs/<id>.log (O_NOFOLLOW): the job fails 'internal', never stays queued
      throw new Error(`cannot open the job log: ${(e as Error).message}`);
    }
    log.line(`${iso()} measure job ${jobId} started (pid ${process.pid}): ${job.lastRunDir}`);
    const target = measureTargetFor(arg, o.caller);
    if (job.lastRunDir === null || canonicalDir(target.dir) !== canonicalDir(job.lastRunDir)) throw new ConfigError(`Job ${jobId} is for ${job.lastRunDir}, not ${target.dir}`);
    const hooks: MeasureOptions = {
      ...o.where,
      log: (line) => log?.line(line),
      shouldStop: () => cancelRequested(jobId),
      onTotal: (n) => {
        total = n;
        write({ progress: progress() });
      },
      onState: () => {
        done += 1;
      },
      // The heartbeat from inside the work (setInterval cannot fire while measure runs synchronously):
      // after each state, per source node of the structural pass and before each file write.
      onTick: () => {
        if (Date.now() - lastWrite >= PROGRESS_WRITE_MS) write({ progress: progress() });
      },
    };
    if (target.set) measureSet(target.set, hooks);
    else measureRun(target.dir, hooks);
    write({ state: 'done', finishedAt: iso(), exitCode: 0, error: null, progress: { phase: 'measure', done, total: done } });
    log?.line(`${iso()} done: ${done} states measured`);
    return 0;
  } catch (e) {
    const code = measureErrorCode(e);
    const message = e instanceof Error ? e.message : String(e);
    log?.line(`${iso()} ${code === 'cancelled' ? 'cancelled' : `failed (${code})`}: ${message}`);
    if (code === 'internal' && e instanceof Error && e.stack) log?.line(e.stack);
    if (code === 'cancelled') {
      write({ state: 'cancelled', finishedAt: iso(), exitCode: null, error: { code, message }, progress: progress() });
      return 0;
    }
    write({ state: 'failed', finishedAt: iso(), exitCode: 1, error: { code, message }, progress: progress() });
    return 1;
  } finally {
    clearInterval(timer);
    log?.close();
  }
}

