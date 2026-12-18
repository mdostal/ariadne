// Bounded waits and the browser process (dead-page triage review, 2026-12-03).
//
// withTimeout: the one plain "this promise, or give up after ms" race the crawler, the capture and the
// queue's version probe share (test/unbounded-calls.ts treats its arguments as bounded).
//
// For any code that runs a browser inside a crawl session or a queue cycle (review round 2: the sign-in
// branch, which calls openProbePage and Playwright inside a queue cycle, builds on these):
// - OWN_SIGNALS / launchChromium: launch Chromium with Playwright's own SIGINT/SIGTERM/SIGHUP handlers
//   off, as the crawler and the queue's version probe do. With them on, a signal closes the browser
//   under the step in flight, which then fails as if the page had closed by itself and fails the job;
//   the worker owns those signals and stops the cycle resumably instead.
// - stopCheck / StepCutError: a stop check to run before a long step (a cancel, a signal, a disk floor:
//   QueueContext.shouldStop), which throws StepCutError('stopped') when the stop is due.
// - boundedStep: one step raced against its time limit and a stop polled every STOP_POLL_MS: the step's
//   value, or StepCutError ('stuck' or 'stopped'). The step that lost is left running; close its
//   browser afterwards (closeBrowserBounded). test/unbounded-calls.ts treats its arguments as bounded.
//
// The browser process: a browser that does not close in time used to be left to Playwright, which
// kills the browsers it launched when this process exits. A queue worker never exits between cycles,
// so those piled up. Now its process is killed, by the pid the browser itself reports for its main
// process through Playwright's browser DevTools session (SystemInfo.getProcessInfo), read right after
// the launch while it answers. The pid is only ever killed when it is still a child of this process
// (its parent pid, from /proc) and leads its own process group (Playwright launches browsers detached,
// so the group is exactly that browser and its helpers): never a pid found by name, never a reused pid.
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type LaunchOptions } from 'playwright';
import { PRODUCTION_SECRET_ENV } from '../clerk.ts';

/** The bound on a page call that has no timeout of its own (an evaluate, a handle read, a DevTools send). */
export const PAGE_STEP_TIMEOUT_MS = 60_000;
/** Added to a call's own timeout (a navigation, a capture) before the step around it is cut off. */
export const PAGE_STEP_GRACE_MS = 15_000;
/** How long a browser may take to close before its process is killed. */
export const BROWSER_CLOSE_WAIT_MS = 30_000;
/** How long a killed browser process group may take to be gone. */
const KILL_WAIT_MS = 5_000;

/** How often boundedStep checks whether a stop came due (the crawler's PAUSE_SLICE_MS). */
export const STOP_POLL_MS = 250;

/** Playwright's own signal handlers, off: the process owns SIGINT, SIGTERM and SIGHUP (see the top of this file). */
export const OWN_SIGNALS = Object.freeze({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false } as const);

/**
 * chromium.launch with Playwright's signal handlers off (OWN_SIGNALS), as the crawler and the queue's
 * version probe launch. Bound it like any browser call (boundedStep), with Playwright's own `timeout`
 * set, and read browserPid() right after, so closeBrowserBounded can kill a browser that hangs on close.
 */
// unbounded-ok: Playwright's own launch timeout bounds it, and every caller bounds it as well (test/unbounded-calls.ts checks each caller).
export function launchChromium(opts: Omit<LaunchOptions, 'handleSIGINT' | 'handleSIGTERM' | 'handleSIGHUP'>): Promise<Browser> {
  return chromium.launch({ ...browserEnv(), ...opts, ...OWN_SIGNALS });
}

/**
 * The per-user cache folder a launched browser gets when the caller set no XDG_CACHE_HOME:
 * <tmpdir>/ariadne-browser-cache-<user>, private (0700). Without it, fontconfig in Chromium writes
 * ~/.cache/fontconfig whenever the system font cache does not cover every installed font (a fresh CI
 * runner, a fresh machine), and a crawl must leave HOME as it found it.
 */
export function browserCacheHome(): string {
  const dir = join(tmpdir(), `ariadne-browser-cache-${userInfo().username}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/**
 * The environment of a launched browser: the caller's, without the production secret key (it is used from
 * Node alone, src/clerk.ts signInTicket), and with XDG_CACHE_HOME set to browserCacheHome() when the
 * caller set none, so the browser writes no cache into HOME.
 */
export function browserEnv(env: NodeJS.ProcessEnv = process.env, cacheHome: () => string = browserCacheHome): { env: Record<string, string> } {
  const out = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[0] !== PRODUCTION_SECRET_ENV && e[1] !== undefined));
  if (!out.XDG_CACHE_HOME) out.XDG_CACHE_HOME = cacheHome();
  return { env: out };
}

/** A step was cut short: 'stuck', it did not settle within its time limit; 'stopped', a stop came due (boundedStep, stopCheck). */
export class StepCutError extends Error {
  constructor(readonly why: 'stuck' | 'stopped', message: string) {
    super(message);
  }
}

/** Throws StepCutError('stopped') when `stop()` holds: run it before a long step. `what` names the step for the message. */
export function stopCheck(stop: () => boolean, what: string, cut: (why: 'stopped', message: string) => Error = (w, m) => new StepCutError(w, m)): void {
  if (stop()) throw cut('stopped', `stopped before the ${what}`);
}

/**
 * Runs one step, `run()`, raced against `ms` and against `stop`, polled every STOP_POLL_MS. Returns its
 * value, passes on its own error, or throws (through `cut`, default StepCutError) 'stuck' when `ms`
 * passed first ("the <what> did not settle within <s> s") or 'stopped' when the stop came due first
 * ("stopped during the <what>"). A stop already due throws before the step starts. The step that lost
 * is left running, its outcome dropped: whoever owns its browser closes it afterwards.
 */
export async function boundedStep<T>(
  what: string, run: () => Promise<T>, ms: number, stop: () => boolean = () => false,
  cut: (why: 'stuck' | 'stopped', message: string) => Error = (w, m) => new StepCutError(w, m),
): Promise<T> {
  stopCheck(stop, what, cut);
  type Out = { ok: true; v: T } | { ok: false; e: unknown } | { stuck: true } | { stop: true };
  let timer: NodeJS.Timeout | undefined;
  let poll: NodeJS.Timeout | undefined;
  let call: Promise<T>;
  try {
    call = run();
  } catch (e) {
    call = Promise.reject(e);
  }
  try {
    const out = await Promise.race<Out>([
      call.then((v): Out => ({ ok: true, v }), (e: unknown): Out => ({ ok: false, e })),
      new Promise<Out>((r) => {
        timer = setTimeout(() => r({ stuck: true }), ms);
        poll = setInterval(() => { if (stop()) r({ stop: true }); }, STOP_POLL_MS);
      }),
    ]);
    if ('stuck' in out) throw cut('stuck', `the ${what} did not settle within ${Math.round(ms / 100) / 10} s`);
    if ('stop' in out) throw cut('stopped', `stopped during the ${what}`);
    if (!out.ok) throw out.e;
    return out.v;
  } finally {
    clearTimeout(timer);
    clearInterval(poll);
  }
}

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
