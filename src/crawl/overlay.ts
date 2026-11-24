// Contract C6, overlay half: ARIADNE_HOME/targets/<target>/overlay.json, the uncommitted store for
// live priorities (this story) and accepted flows and suggestion status (flows-accept-cli, 4b).
// Design discussion §3b #8: the UI and the CLI never write tracked config; `flows export`, run by a
// person, is the only path from the overlay into configs/.
//
// - Only the CLI writes the overlay (`ariadne priorities`, later `ariadne flows`), always inside
//   withOverlayLock() (ARIADNE_HOME/targets/<target>/overlay.lock, SEC MIN-2) and always through
//   writePrivateAtomic (0600, atomic rename, R11). The crawl lock is never taken: the crawler only
//   reads the overlay, and the rename means it never sees a partial file.
// - overlayHash = sha256 of the overlay's canonical JSON (canonicalJson in src/config.ts), null when
//   there is no file. The crawler records it in CheckpointV2.overlayHash and re-scores its frontier
//   when the file's hash differs (D10 part 5).
// - The file is user-writable input, so it is validated strictly on every read: unknown keys are
//   refused (so no safety key, start URL or allowed origin can ride in it), its target must be the
//   directory's, it is at most MAX_OVERLAY_BYTES, and its patterns follow the tracked-config rules
//   minus `{ re }` (validateTextPattern with allowRegex false, SEC MOD-9). No path from it is ever opened.
//
// The writers and overlay.lock (src/lock.ts) live here; src/read must never import this module. It
// imports src/crawl/overlay-format.ts instead (loadOverlay).
import { join } from 'node:path';
import { LockError, acquireLock } from '../lock.ts';
import { ariadneHome, ensurePrivateDir, homePath, writePrivateAtomic } from '../paths.ts';
import {
  assertTarget, MAX_OVERLAY_BYTES, MAX_OVERLAY_ENTRIES, OVERLAY_VERSION, OverlayError, overlayPath, PRIORITY_ID_RE, priorityId, readOverlay,
  validateOverlay, validatePriorityInput, type Overlay, type OverlayPriority, type PriorityInput,
} from './overlay-format.ts';

// The pure half (types, limits, validation, parse, hash, the confined read) lives in
// overlay-format.ts so src/read can import it without reaching src/lock.ts.
export * from './overlay-format.ts';

// ---------- writers ----------

/** An empty overlay of `target`. */
function emptyOverlay(target: string, now: string): Overlay {
  return { overlayVersion: OVERLAY_VERSION, target, updatedAt: now, priorities: [], acceptedFlows: [], suggestionStatus: {} };
}

/**
 * Writes `o` as the overlay of its target: sets updatedAt, validates it, and replaces the file
 * atomically (writePrivateAtomic: 0600, rename). ARIADNE_HOME, targets/ and the target directory
 * are made private (0700). Call it inside withOverlayLock() only.
 */
export function writeOverlay(o: Overlay, now = new Date().toISOString()): void {
  const next = { ...o, updatedAt: now };
  validateOverlay(next, o.target);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_OVERLAY_BYTES) throw new OverlayError(`the overlay would be larger than ${MAX_OVERLAY_BYTES} bytes`);
  const path = overlayPath(o.target);
  targetDir(o.target);
  writePrivateAtomic(path, text);
}

/** ARIADNE_HOME/targets/<target>, created 0700 (ARIADNE_HOME and targets/ too). */
function targetDir(target: string): string {
  ensurePrivateDir(ariadneHome());
  ensurePrivateDir(homePath('targets'));
  return ensurePrivateDir(homePath('targets', target));
}

/** How long a writer waits for overlay.lock before giving up (LockError, code 'lock-held'). */
export const OVERLAY_LOCK_WAIT_MS = 15_000;

function napSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Runs `fn` holding ARIADNE_HOME/targets/<target>/overlay.lock (SEC MIN-2): every read-modify-write
 * of an overlay runs inside it, so two writers never lose an update. Taken with acquireLock()
 * (src/lock.ts: atomic create, a dead holder's lock is taken over), retried until
 * OVERLAY_LOCK_WAIT_MS, released in finally. Never the crawl lock.
 */
export function withOverlayLock<T>(target: string, fn: () => T): T {
  assertTarget(target);
  const lock = join(targetDir(target), 'overlay.lock');
  const until = Date.now() + OVERLAY_LOCK_WAIT_MS;
  let release: () => void;
  for (;;) {
    try {
      release = acquireLock(lock, 'overlay write');
      break;
    } catch (e) {
      if (!(e instanceof LockError) || Date.now() > until) throw e;
      napSync(5 + Math.floor(Math.random() * 20));
    }
  }
  try {
    return fn();
  } finally {
    release();
  }
}

/**
 * Sets the priority of `p.match` in the overlay of `target`: the entry with the same id is updated
 * in place (weight, source, at), otherwise one is appended. acceptedFlows and suggestionStatus are
 * written back exactly as read. Returns the entry's id.
 */
export function upsertPriority(target: string, p: PriorityInput, now = new Date().toISOString()): { id: string } {
  assertTarget(target);
  validatePriorityInput(p);
  const id = priorityId(p.match);
  withOverlayLock(target, () => {
    const o = readOverlay(target) ?? emptyOverlay(target, now);
    const entry: OverlayPriority = { id, match: p.match, weight: p.weight, source: p.source, at: now };
    const i = o.priorities.findIndex((x) => x.id === id);
    const priorities = i < 0 ? [...o.priorities, entry] : o.priorities.map((x, j) => (j === i ? entry : x));
    if (priorities.length > MAX_OVERLAY_ENTRIES) throw new OverlayError(`the overlay holds at most ${MAX_OVERLAY_ENTRIES} priorities`);
    writeOverlay({ ...o, priorities }, now);
  });
  return { id };
}

/** Removes priority `id` from the overlay of `target`. Returns false (writing nothing) when there is no such entry. */
export function removePriority(target: string, id: string, now = new Date().toISOString()): boolean {
  assertTarget(target);
  if (!PRIORITY_ID_RE.test(id)) throw new OverlayError(`a priority id must match ${PRIORITY_ID_RE.source} (got ${JSON.stringify(id.slice(0, 40))})`);
  return withOverlayLock(target, () => {
    const o = readOverlay(target);
    if (o === null || !o.priorities.some((x) => x.id === id)) return false;
    writeOverlay({ ...o, priorities: o.priorities.filter((x) => x.id !== id) }, now);
    return true;
  });
}
