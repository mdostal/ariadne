// The Jobs tab's count (pass 3): pure, so the shell and its unit test read the same rule. Kept apart from
// the client component (components/PrimaryNav.tsx) so node --test can import it.

/** The Jobs tab's count: the stalled jobs first (warning), else the active ones; and its words. */
export function jobsCount(active: number, stalled: number, queued: number): { n: number; warn: boolean; words: string } | null {
  if (active <= 0 && stalled <= 0) return null;
  const running = Math.max(0, active - queued - stalled);
  const rest = [running > 0 ? `${running} running` : null, queued > 0 ? `${queued} queued` : null].filter((p): p is string => p !== null);
  if (stalled > 0) return { n: stalled, warn: true, words: [" not responding", ...rest].join(", ") };
  if (queued === 0) return { n: running, warn: false, words: " running" };
  if (running === 0) return { n: queued, warn: false, words: " queued" };
  return { n: active, warn: false, words: ` active: ${rest.join(", ")}` };
}
