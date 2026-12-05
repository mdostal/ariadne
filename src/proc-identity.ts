// Process identity (SEC MIN-2: a pid can be reused). No lock, writer or crawler code: src/jobs.ts and the
// read library reach this module, and their import guards forbid src/lock.ts.
import { readFileSync, readlinkSync } from 'node:fs';

/** This boot's id (/proc/sys/kernel/random/boot_id), or null where there is none. */
export function bootId(): string | null {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || null;
  } catch {
    return null;
  }
}

/**
 * This process's pid namespace (`pid:[<inode>]`, the /proc/self/ns/pid link), or null where there is
 * none. Two processes with the same one see the same pids; a pid recorded in another one cannot be
 * looked up here at all (review round 2: isOrphaned).
 */
export function pidNamespace(): string | null {
  try {
    return readlinkSync('/proc/self/ns/pid') || null;
  } catch {
    return null;
  }
}
