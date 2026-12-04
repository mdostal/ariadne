// Bounded waits and the browser process (dead-page triage review, 2026-12-03).
//
// withTimeout: the one plain "this promise, or give up after ms" race the crawler, the capture and the
// queue's version probe share (test/unbounded-calls.ts treats its arguments as bounded).
//
// The browser process: a browser that does not close in time used to be left to Playwright, which
// kills the browsers it launched when this process exits. A queue worker never exits between cycles,
// so those piled up. Now its process is killed, by the pid the browser itself reports for its main
// process through Playwright's browser DevTools session (SystemInfo.getProcessInfo), read right after
// the launch while it answers. The pid is only ever killed when it is still a child of this process
// (its parent pid, from /proc) and leads its own process group (Playwright launches browsers detached,
// so the group is exactly that browser and its helpers): never a pid found by name, never a reused pid.
import { readFileSync, readdirSync } from 'node:fs';
import type { Browser } from 'playwright';

/** The bound on a page call that has no timeout of its own (an evaluate, a handle read, a DevTools send). */
export const PAGE_STEP_TIMEOUT_MS = 60_000;
/** Added to a call's own timeout (a navigation, a capture) before the step around it is cut off. */
export const PAGE_STEP_GRACE_MS = 15_000;
/** How long a browser may take to close before its process is killed. */
export const BROWSER_CLOSE_WAIT_MS = 30_000;
/** How long a killed browser process group may take to be gone. */
const KILL_WAIT_MS = 5_000;

/** `p`'s outcome, or `fallback` once `ms` have passed (a rejection of `p` before then is passed on). The timer never keeps the process alive. */
export async function withTimeout<T, U>(p: Promise<T>, ms: number, fallback: U): Promise<T | U> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<U>((r) => { timer = setTimeout(() => r(fallback), ms); timer.unref?.(); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fields of /proc/<pid>/stat: state, parent pid, process group. Null when the process is gone. */
function procStat(pid: number): { state: string; ppid: number; pgrp: number } | null {
  let raw: string;
  try {
    raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return null;
  }
  // "<pid> (<comm>) <state> <ppid> <pgrp> ...": comm may hold spaces and parentheses; it ends at the last ')'.
  const rest = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
  return { state: rest[0], ppid: Number(rest[1]), pgrp: Number(rest[2]) };
}

/** True while `pid` exists and is not a zombie. */
export function processAlive(pid: number): boolean {
  const st = procStat(pid);
  return st !== null && st.state !== 'Z' && st.state !== 'X';
}

/** Live members (not zombies) of process group `pgrp`. Linux only (/proc); elsewhere none are found. */
export function groupMembers(pgrp: number): number[] {
  let names: string[];
  try {
    names = readdirSync('/proc');
  } catch {
    return [];
  }
  return names.filter((n) => /^\d+$/.test(n)).map(Number).filter((pid) => {
    const st = procStat(pid);
    return st !== null && st.pgrp === pgrp && st.state !== 'Z' && st.state !== 'X';
  });
}

/**
 * The pid of `browser`'s main process, as the browser reports it, when it is a child of this process
 * leading its own process group; otherwise null (a browser connected over the network, or not Linux).
 * Bounded: a browser that does not answer within `ms` gives null.
 */
export async function browserPid(browser: Browser, ms = 5_000): Promise<number | null> {
  try {
    return await withTimeout((async () => {
      const s = await browser.newBrowserCDPSession();
      try {
        const info = (await s.send('SystemInfo.getProcessInfo' as never)) as { processInfo?: { type: string; id: number }[] };
        const pid = info.processInfo?.find((p) => p.type === 'browser')?.id;
        if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 1) return null;
        const st = procStat(pid);
        return st !== null && st.ppid === process.pid && st.pgrp === pid ? pid : null;
      } finally {
        void s.detach().catch(() => {});
      }
    })(), ms, null);
  } catch {
    return null;
  }
}

/**
 * Kills the browser process group led by `pid` (SIGKILL) and waits until none of it is left. Only when
 * `pid` is still this process's child leading its group (otherwise it is gone already, or the pid was
 * reused: nothing is killed). Returns true when nothing of the group is left.
 */
export async function killBrowserProcess(pid: number): Promise<boolean> {
  const st = procStat(pid);
  if (st === null || st.state === 'Z') return groupMembers(pid).length === 0;
  if (st.ppid !== process.pid || st.pgrp !== pid) return false;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // gone in between
  }
  const until = Date.now() + KILL_WAIT_MS;
  while (Date.now() < until) {
    if (!processAlive(pid) && groupMembers(pid).length === 0) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !processAlive(pid) && groupMembers(pid).length === 0;
}

/**
 * Closes `browser`, waiting at most `waitMs`. One that does not close in time is logged, and its
 * process killed by `pid` (browserPid at launch) and confirmed gone. Never throws.
 */
export async function closeBrowserBounded(browser: Browser | null | undefined, pid: number | null, log: (m: string) => void, waitMs = BROWSER_CLOSE_WAIT_MS): Promise<void> {
  if (!browser) return;
  const closed = await withTimeout(browser.close().then(() => true, () => true), waitMs, false);
  if (closed) return;
  if (pid === null) {
    log(`  ! the browser did not close within ${Math.round(waitMs / 1000)} s, and its process id is unknown: left to Playwright's exit handler`);
    return;
  }
  const gone = await killBrowserProcess(pid);
  log(`  ! the browser did not close within ${Math.round(waitMs / 1000)} s: its process ${pid} was killed${gone ? ' and is gone' : ', but is still there'}`);
}
