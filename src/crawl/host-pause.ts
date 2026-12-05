// Host pauses (crawl follow-ups, review A-1). The host's pause tool (`pantheon-pause on`) freezes every
// agent's cgroup, and a SIGSTOP does the same to one process: nothing of the process runs, for minutes or
// hours. Before this, the crawler counted that time as crawl time, so on thaw its time budget looked
// spent and the step in flight was cut ("time limit 300s" after a 44-minute freeze), or a page call's
// own timer fired and the page was recorded as timing out.
//
// HostPauseClock tells such a gap apart from the rest. A timer that should have fired (a tick every
// tickMs, or any check in between) comes far later than due (at least minGapMs), and over that gap:
// - the wall clock and the monotonic clock moved together (a wall-clock jump, NTP or a suspend that
//   stops the monotonic clock, moves one without the other);
// - the process used almost no CPU (a busy event loop, a long synchronous write of JSON, uses CPU close
//   to the gap).
// That gap is paused time, reported to onPause. The check is synchronous and cheap, so the crawler runs
// it wherever it reads its clocks: whichever of its timers fires first after a thaw sees the gap before
// it judges a time limit or a step bound.
import { performance } from 'node:perf_hooks';

/** How often the clock ticks on its own (a check also counts as a tick). */
export const HOST_PAUSE_TICK_MS = 1_000;
/** A gap shorter than this is never taken as a pause (a slow disk write, a busy host). */
export const HOST_PAUSE_MIN_MS = 30_000;
/** Over a gap, the CPU the process may have used and still count as paused: this fraction of the gap. */
const PAUSE_CPU_FRACTION = 0.25;

export interface HostPauseOptions {
  tickMs?: number;
  minGapMs?: number;
  /** Tests: the clocks (default performance.now, Date.now) and the process's CPU time in ms (default process.cpuUsage). */
  mono?: () => number;
  wall?: () => number;
  cpuMs?: () => number;
  /** A pause was seen: `ms` paused, from `fromWall` to `toWall` (ms since the epoch). */
  onPause?: (ms: number, fromWall: number, toWall: number) => void;
}

const cpuNow = (): number => {
  const u = process.cpuUsage();
  return (u.user + u.system) / 1000;
};

export class HostPauseClock {
  private readonly tickMs: number;
  private readonly minGapMs: number;
  private readonly mono: () => number;
  private readonly wall: () => number;
  private readonly cpuMs: () => number;
  private readonly onPause: (ms: number, fromWall: number, toWall: number) => void;
  private last: { mono: number; wall: number; cpu: number };
  private timer: NodeJS.Timeout | null = null;
  /** Paused time seen since this clock was made, in ms. */
  pausedMs = 0;

  constructor(o: HostPauseOptions = {}) {
    this.tickMs = o.tickMs ?? HOST_PAUSE_TICK_MS;
    this.minGapMs = Math.max(o.minGapMs ?? HOST_PAUSE_MIN_MS, 2 * this.tickMs);
    this.mono = o.mono ?? (() => performance.now());
    this.wall = o.wall ?? Date.now;
    this.cpuMs = o.cpuMs ?? cpuNow;
    this.onPause = o.onPause ?? (() => {});
    this.last = { mono: this.mono(), wall: this.wall(), cpu: this.cpuMs() };
  }

  /** Starts the clock's own tick (unref'd: it never keeps the process alive). */
  start(): void {
    if (this.timer !== null) return;
    this.last = { mono: this.mono(), wall: this.wall(), cpu: this.cpuMs() };
    this.timer = setInterval(() => this.check(), this.tickMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** Looks at the time since the last check or tick; returns the paused ms it found (0: none). */
  check(): number {
    const now = { mono: this.mono(), wall: this.wall(), cpu: this.cpuMs() };
    const gapMono = now.mono - this.last.mono;
    const gapWall = now.wall - this.last.wall;
    const cpu = now.cpu - this.last.cpu;
    const from = this.last.wall;
    this.last = now;
    if (gapMono < this.minGapMs) return 0;
    // The two clocks in step: within a second, or 2 % of the gap.
    if (Math.abs(gapWall - gapMono) > Math.max(1_000, 0.02 * gapMono)) return 0;
    // Little CPU over the gap: the process did not run (a busy loop would show CPU close to the gap).
    if (cpu > PAUSE_CPU_FRACTION * gapMono) return 0;
    // One tick of the gap is what was due anyway.
    const ms = Math.max(0, gapMono - this.tickMs);
    if (ms === 0) return 0;
    this.pausedMs += ms;
    this.onPause(ms, from, now.wall);
    return ms;
  }

  /** Marks now as checked without judging the gap (after a wait the caller accounts for itself). */
  reset(): void {
    this.last = { mono: this.mono(), wall: this.wall(), cpu: this.cpuMs() };
  }
}
