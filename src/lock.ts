// Politeness guards: one crawl at a time per machine, and no crawling while the host is busy.
import { randomBytes } from 'node:crypto';
import { closeSync, fstatSync, linkSync, lstatSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import { DEFAULT_MAX_LOAD_WAIT_SEC, type PolitenessConfig } from './config.ts';
import { ariadneHome, ensurePrivateDir, homePath, openPrivateExclusive } from './paths.ts';

/** ARIADNE_LOCK, else ARIADNE_HOME/crawl.lock, else ~/.ariadne/crawl.lock (D4). */
export function defaultLockPath(): string {
  return process.env.ARIADNE_LOCK || homePath('crawl.lock');
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export class LockError extends Error {}

// ---------- process identity (SEC MIN-2: a pid can be reused) ----------

// bootId and pidNamespace live in src/proc-identity.ts (no lock code), so src/jobs.ts can use them
// without the read library's import guards reaching this module. Re-exported for existing callers.
import { bootId, pidNamespace } from './proc-identity.ts';
export { bootId, pidNamespace };

/** Process `pid`'s start time in clock ticks since boot (/proc/<pid>/stat field 22), or null. */
export function processStartTime(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // Fields after the command name, which is in parentheses and may contain spaces: field 3 onwards.
    const after = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return after[19] ?? null; // field 22
  } catch {
    return null;
  }
}

/** What a lock file holds: its holder, how to tell that holder from a later process with its pid, and its owner token. */
export interface LockBody {
  pid: number; startedAt: string; info: string;
  /** Random per acquisition: ownership is decided by this, never by inode (inodes are reused). */
  token: string;
  /** The holder's boot id and process start time (null where /proc has none). */
  boot: string | null; pidStart: string | null;
}

/**
 * Whether the lock body's holder is still running: its pid is alive and, when the body records them,
 * it is the same boot and the pid's start time is unchanged (a pid reused after a reboot or a pid
 * wrap is not the holder). A body that names no pid is not held.
 */
export function holderAlive(b: Partial<LockBody>): boolean {
  if (!b.pid || !Number.isInteger(b.pid) || !alive(b.pid)) return false;
  if (typeof b.boot === 'string') {
    const now = bootId();
    if (now !== null && now !== b.boot) return false;
  }
  if (typeof b.pidStart === 'string') {
    const now = processStartTime(b.pid);
    if (now !== null && now !== b.pidStart) return false;
  }
  return true;
}

/** A lock file's body; null when there is none. Damaged content reads as {} (held by nobody), or throws with `strict`. */
function readBody(path: string, strict = false): Partial<LockBody> | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    const v = JSON.parse(text) as unknown;
    if (v && typeof v === 'object') return v as Partial<LockBody>;
  } catch {
    // damaged below
  }
  if (strict) throw new Error('not a lock body');
  return {}; // damaged (a lock is never written in place): held by nobody
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Creates the lock file at `path` with `body` in one step: the body is written to a private temp file
 * and hard-linked into place (link fails with EEXIST when a lock exists), so a lock file is never seen
 * empty or half-written. The identity is taken from the temp file's descriptor before the link
 * (fstat), never from the path after it. Throws EEXIST when a lock exists.
 */
export function createLockFile(path: string, body: string): { ino: number; dev: number } {
  const tmp = `${path}.new-${process.pid}-${randomBytes(4).toString('hex')}`;
  const fd = openPrivateExclusive(tmp); // 0600; creates a missing directory 0700
  let id: { ino: number; dev: number };
  try {
    try {
      writeSync(fd, body);
      const st = fstatSync(fd);
      id = { ino: st.ino, dev: st.dev };
    } finally {
      closeSync(fd);
    }
    linkSync(tmp, path);
    return id;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** How long a takeover file may stand before it is judged abandoned (its section takes microseconds). */
const TAKEOVER_STALE_MS = 10_000;
/**
 * How long a caller waits for a busy takeover file, in 5 ms steps. Short on purpose: the section takes
 * microseconds, and this wait blocks the event loop (a job's heartbeat timer must not starve).
 */
const TAKEOVER_WAIT_MS = 250;

/**
 * Runs `fn` holding `<path>.takeover`, a short-lived exclusive (O_EXCL) file that serializes every
 * removal of the lock at `path`: a stale-lock takeover and a holder's release. Inside it nobody else
 * removes or replaces the lock, so `fn` can re-check and act without a gap. The lock itself is never
 * renamed. A takeover file whose holder is not running, or that is older than TAKEOVER_STALE_MS, is
 * abandoned and removed (only when it is still the file judged so). Returns null when the takeover
 * file stayed busy for TAKEOVER_WAIT_MS.
 */
function withTakeover<T>(path: string, fn: (stillMine: () => boolean) => T): { value: T } | null {
  const mutex = `${path}.takeover`;
  const token = randomBytes(8).toString('hex');
  const deadline = Date.now() + TAKEOVER_WAIT_MS;
  for (;;) {
    try {
      createLockFile(mutex, JSON.stringify({ pid: process.pid, boot: bootId(), pidStart: processStartTime(process.pid), token, startedAt: new Date().toISOString(), info: 'takeover' }));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let mtime = Date.now();
      try {
        mtime = lstatSync(mutex).mtimeMs;
      } catch {
        continue; // gone meanwhile
      }
      let held: Partial<LockBody> | null;
      try {
        held = readBody(mutex, true);
      } catch (err) {
        // A takeover file that cannot be read or parsed is never written that way (createLockFile):
        // someone else put it there. Refuse instead of guessing.
        throw new LockError(`Cannot read ${mutex} (${(err as Error).message}); remove it by hand once no crawl is running`);
      }
      if (held !== null && (!holderAlive(held) || Date.now() - mtime > TAKEOVER_STALE_MS)) {
        // Abandoned: remove it, but only while it is still that file (same token).
        const again = readBody(mutex);
        if (again !== null && again.token === held.token) rmSync(mutex, { force: true });
        continue;
      }
      if (Date.now() > deadline) return null;
      sleepSync(5);
      continue;
    }
    // Re-read right before acting: the takeover file still holds this call's token (nobody judged it
    // abandoned and replaced it meanwhile).
    const stillMine = (): boolean => {
      try {
        return readBody(mutex)?.token === token;
      } catch {
        return false;
      }
    };
    try {
      return { value: fn(stillMine) };
    } finally {
      const b = readBody(mutex);
      if (b !== null && b.token === token) rmSync(mutex, { force: true });
    }
  }
}

/**
 * Take the machine-wide crawl lock. Throws if another live crawl holds it. A stale lock (its holder
 * is not running: a dead pid, a pid reused after a reboot or a wrap, or a damaged file) is taken over
 * inside `<path>.takeover` (SEC MIN-2): the lock is re-read there and removed only if it is still the
 * stale one, so two processes never both take it, and a live lock is never moved or removed. The
 * returned release removes the lock only while it holds this acquisition's random token.
 */
export function acquireLock(path = defaultLockPath(), info = ''): () => void {
  // ARIADNE_HOME is Ariadne's own directory, so it is made private (0700). A lock placed elsewhere
  // through ARIADNE_LOCK may sit in a shared directory, whose mode is left alone.
  if (resolve(dirname(path)) === ariadneHome()) ensurePrivateDir(ariadneHome());
  const token = randomBytes(16).toString('hex');
  const body: LockBody = { pid: process.pid, startedAt: new Date().toISOString(), info, token, boot: bootId(), pidStart: processStartTime(process.pid) };
  const text = JSON.stringify(body);
  const busy = (h: Partial<LockBody>): LockError => new LockError(`Another crawl is running (pid ${h.pid}${h.info ? `, ${h.info}` : ''}); lock ${path}`);
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      createLockFile(path, text);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const drop = (): void => {
          const b = readBody(path);
          if (b !== null && b.token === token) rmSync(path, { force: true });
        };
        if (withTakeover(path, drop) === null) drop();
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const judged = readBody(path);
      if (judged === null) continue; // released meanwhile: try again
      if (holderAlive(judged)) throw busy(judged);
      const r = withTakeover(path, (stillMine) => {
        const now = readBody(path);
        if (now === null) return; // released meanwhile
        // Only the file judged stale is removed: a lock that changed is judged again by the next attempt.
        if (now.token !== judged.token || JSON.stringify(now) !== JSON.stringify(judged)) return;
        if (holderAlive(now)) throw busy(now);
        if (!stillMine()) return; // the takeover file is no longer ours: act on nothing, try again
        rmSync(path, { force: true });
      });
      if (r === null) throw new LockError(`Could not take crawl lock ${path}: a takeover of a stale lock is in progress`);
    }
  }
  throw new LockError(`Could not take crawl lock ${path}`);
}

/**
 * Proof that the caller holds the crawl lock (C9). Whoever acquired it releases it; a callee handed
 * a LockHandle (runCrawlSet's `lockHeld`) never acquires the lock again and never releases it.
 */
export interface LockHandle { readonly path: string; release(): void }

/**
 * acquireLock() as a LockHandle: the one way the set runner and the run-queue worker take the lock.
 * Like acquireLock it is not re-entrant: a second call from this process throws LockError (R22).
 */
export function acquireLockHandle(path = defaultLockPath(), info = ''): LockHandle {
  const release = acquireLock(path, info);
  return { path, release };
}

/** Block while the host is busy; timeout throws so callers cannot silently bypass the guard. */
export async function waitForLoad(
  p: Pick<PolitenessConfig, 'maxLoadAvg' | 'loadWaitSec' | 'maxLoadWaitSec'>,
  log: (m: string) => void = console.log,
  load: () => number = () => loadavg()[0],
  /** Returns true when the caller must stop waiting (e.g. its session limit is up). */
  giveUp: () => boolean = () => false,
): Promise<boolean> {
  if (!p.maxLoadAvg) return true;
  const maxWaitSec = p.maxLoadWaitSec ?? DEFAULT_MAX_LOAD_WAIT_SEC;
  if (!Number.isFinite(maxWaitSec) || maxWaitSec <= 0 || !Number.isFinite(p.loadWaitSec) || p.loadWaitSec <= 0) {
    throw new Error('load wait intervals must be finite and > 0');
  }
  const deadline = performance.now() + maxWaitSec * 1000;
  let warned = false;
  while (true) {
    if (giveUp()) {
      log('giving up the wait for host load');
      return false;
    }
    if (warned && performance.now() >= deadline) {
      throw new Error(`Host load wait timed out after ${maxWaitSec}s (maxLoadAvg ${p.maxLoadAvg}). Retry when the host is quieter, raise politeness.maxLoadWaitSec, or set politeness.maxLoadAvg to 0 to skip the load guard (crawl: --max-load 0).`);
    }
    const current = load();
    if (current <= p.maxLoadAvg) {
      if (warned) log(`load ${current.toFixed(1)}; continuing`);
      return true;
    }
    if (!warned) log(`load ${current.toFixed(1)} > ${p.maxLoadAvg}; waiting up to ${maxWaitSec}s (set politeness.maxLoadAvg to 0, or crawl with --max-load 0, to skip)`);
    warned = true;
    // Cap each sleep by the deadline, even when the configured check interval is longer.
    const until = Math.min(deadline, performance.now() + p.loadWaitSec * 1000);
    while (performance.now() < until && !giveUp()) {
      await new Promise((r) => setTimeout(r, Math.min(5000, Math.max(0, until - performance.now()))));
    }
  }
}
