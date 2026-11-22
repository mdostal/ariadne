// Politeness guards: one crawl at a time per machine, and no crawling while the host is busy.
import { closeSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, resolve } from 'node:path';
import type { PolitenessConfig } from './config.ts';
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

/**
 * Take the machine-wide crawl lock. Throws if another live crawl holds it; a stale lock (dead pid)
 * is taken over. Returns a release function.
 */
export function acquireLock(path = defaultLockPath(), info = ''): () => void {
  // ARIADNE_HOME is Ariadne's own directory, so it is made private (0700). A lock placed elsewhere
  // through ARIADNE_LOCK may sit in a shared directory, whose mode is left alone.
  if (resolve(dirname(path)) === ariadneHome()) ensurePrivateDir(ariadneHome());
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openPrivateExclusive(path); // 0600; creates a missing directory 0700
      writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), info }));
      closeSync(fd);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        rmSync(path, { force: true });
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let holder: { pid?: number; info?: string } = {};
      try {
        holder = JSON.parse(readFileSync(path, 'utf8'));
      } catch {
        /* unreadable: treat as stale */
      }
      if (holder.pid && alive(holder.pid)) {
        throw new LockError(`Another crawl is running (pid ${holder.pid}${holder.info ? `, ${holder.info}` : ''}); lock ${path}`);
      }
      rmSync(path, { force: true });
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

/** Block while the 1-minute load average is above the configured ceiling. */
export async function waitForLoad(
  p: Pick<PolitenessConfig, 'maxLoadAvg' | 'loadWaitSec'>,
  log: (m: string) => void = console.log,
  load: () => number = () => loadavg()[0],
  /** Returns true when the caller must stop waiting (e.g. its session limit is up). */
  giveUp: () => boolean = () => false,
): Promise<boolean> {
  if (!p.maxLoadAvg) return true;
  let warned = false;
  while (load() > p.maxLoadAvg) {
    if (giveUp()) {
      log(`load still ${load().toFixed(1)}; giving up the wait`);
      return false;
    }
    if (!warned) log(`load ${load().toFixed(1)} > ${p.maxLoadAvg}; waiting`);
    warned = true;
    // Poll in short steps so giveUp() is honoured promptly.
    const until = Date.now() + p.loadWaitSec * 1000;
    while (Date.now() < until && !giveUp()) await new Promise((r) => setTimeout(r, Math.min(5000, until - Date.now())));
  }
  if (warned) log(`load ${load().toFixed(1)}; continuing`);
  return true;
}
