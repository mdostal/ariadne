// Scanner fixture (test/unbounded-calls.test.ts): the bounding helpers the scan is told about.

/** `p`'s outcome, or `fallback` after `ms` (GLOBAL_GUARDS knows this name). */
export async function withTimeout<T, U>(p: Promise<T>, ms: number, fallback: U): Promise<T | U> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<U>((r) => { timer = setTimeout(() => r(fallback), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** The fixture's own guard (GUARDS gives it to src/session.ts): `run()` raced against 60 s. */
export function bounded<T>(run: () => Promise<T>): Promise<T | null> {
  return withTimeout(run(), 60_000, null);
}
