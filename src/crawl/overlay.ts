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
import { FLOW_ID_MAX, FLOW_ID_RE, type FlowDecl } from '../measure/config.ts';
import type { StateMatcher } from '../measure/matcher.ts';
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

// ---------- accepted flows and suggestion status (flows-accept-cli) ----------

/** An accepted flow entry of the overlay (C6). */
export type AcceptedFlow = Overlay['acceptedFlows'][number];

/** A suggestion id (C6): 16 lower-case hex. */
export const SUGGESTION_ID_RE = /^[0-9a-f]{16}$/;
/** The flow id an accepted suggestion gets (C6): 'sugg-' + the first 8 hex of its id. */
export const SUGG_FLOW_ID_RE = /^sugg-[0-9a-f]{8}$/;
/** The range of an accept's priority (`flows accept --priority`): an integer. */
export const MAX_ACCEPT_PRIORITY = 100;
/**
 * A flow id a person may give in `flows rename` (C4 FLOW_ID_RE, at most FLOW_ID_MAX characters, the
 * story's /^[a-z0-9][a-z0-9-]{0,63}$/): never 'sugg-…' (reserved for accepted suggestions) and never
 * 'auto:…' (auto flows, which the slug rule excludes anyway).
 */
export function newFlowIdError(id: unknown): string | null {
  if (typeof id !== 'string' || id.length > FLOW_ID_MAX || !FLOW_ID_RE.test(id)) {
    return `a flow id must be a lower-case slug of words joined by single hyphens (${FLOW_ID_RE.source}), at most ${FLOW_ID_MAX} characters (got ${JSON.stringify(typeof id === 'string' ? id.slice(0, 80) : id)})`;
  }
  if (id.startsWith('sugg-')) return `"${id}": ids starting with "sugg-" are reserved for accepted suggestions`;
  return null;
}

/** The C6 flow id of suggestion `suggestionId`: `sugg-${suggestionId.slice(0, 8)}`. */
export function suggestedFlowId(suggestionId: string): string {
  return `sugg-${suggestionId.slice(0, 8)}`;
}

/** What an accept takes from a suggestion (C6 Suggestion fields). */
export interface AcceptInput {
  id: string;
  name: string;
  from: StateMatcher;
  to: StateMatcher;
}

function assertSuggestionId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !SUGGESTION_ID_RE.test(id)) {
    throw new OverlayError(`a suggestion id is 16 lower-case hex characters (got ${JSON.stringify(typeof id === 'string' ? id.slice(0, 40) : id)})`);
  }
}

function assertAcceptPriority(p: number | null): void {
  if (p !== null && (!Number.isInteger(p) || Math.abs(p) > MAX_ACCEPT_PRIORITY)) {
    throw new OverlayError(`the priority must be an integer from -${MAX_ACCEPT_PRIORITY} to ${MAX_ACCEPT_PRIORITY} (got ${p})`);
  }
}

/**
 * Accepts suggestion `s` into the overlay of `target`, inside withOverlayLock (SEC MIN-2), written
 * atomically (writeOverlay). The accepted flow is a C4 FlowDecl (the suggestion's name, from and to)
 * with fromSuggestion `s.id`, `priority` and acceptedAt; its id is `sugg-<first 8 hex>`, or the id it
 * was renamed to (an entry with fromSuggestion `s.id` is updated in place, keeping its id and
 * acceptedAt, so accepting again never adds a second entry). suggestionStatus[s.id] becomes
 * { status: 'accepted', priority, at }. Nothing is written when the overlay already says exactly
 * that (`changed` false), so a repeated accept does not change overlayHash. Throws OverlayError when
 * another flow already has the sugg- id (a hand-made flow or a prefix clash).
 */
export function acceptSuggestion(target: string, s: AcceptInput, priority: number | null, now = new Date().toISOString()): { flowId: string; changed: boolean } {
  assertTarget(target);
  assertSuggestionId(s.id);
  assertAcceptPriority(priority);
  return withOverlayLock(target, () => {
    const o = readOverlay(target) ?? emptyOverlay(target, now);
    const i = o.acceptedFlows.findIndex((f) => f.fromSuggestion === s.id);
    const prev = i < 0 ? null : o.acceptedFlows[i];
    const flowId = prev?.id ?? suggestedFlowId(s.id);
    if (prev === null && o.acceptedFlows.some((f) => f.id === flowId)) {
      throw new OverlayError(`the overlay of ${target} already has a flow ${flowId} that is not suggestion ${s.id}; rename it first`);
    }
    const flow: AcceptedFlow = {
      id: flowId, name: s.name, from: s.from, to: s.to, fromSuggestion: s.id, priority, acceptedAt: prev?.acceptedAt ?? now,
    };
    const st = o.suggestionStatus[s.id];
    if (prev !== null && JSON.stringify(prev) === JSON.stringify(flow) && st?.status === 'accepted' && st.priority === priority) {
      return { flowId, changed: false };
    }
    const acceptedFlows = i < 0 ? [...o.acceptedFlows, flow] : o.acceptedFlows.map((f, j) => (j === i ? flow : f));
    if (acceptedFlows.length > MAX_OVERLAY_ENTRIES) throw new OverlayError(`the overlay holds at most ${MAX_OVERLAY_ENTRIES} accepted flows`);
    const suggestionStatus = { ...o.suggestionStatus, [s.id]: { status: 'accepted' as const, priority, at: now } };
    if (Object.keys(suggestionStatus).length > MAX_OVERLAY_ENTRIES) throw new OverlayError(`the overlay holds at most ${MAX_OVERLAY_ENTRIES} suggestion statuses`);
    writeOverlay({ ...o, acceptedFlows, suggestionStatus }, now);
    return { flowId, changed: true };
  });
}

/**
 * Rejects suggestion `suggestionId` in the overlay of `target`, inside withOverlayLock:
 * suggestionStatus[id] becomes { status: 'rejected', priority: null, at }, and the accepted flow with
 * fromSuggestion `suggestionId` (its sugg- id, or the id it was renamed to) is removed. Returns the id
 * of the removed flow, or null. Nothing is written when it is already rejected with no flow.
 */
export function rejectSuggestion(target: string, suggestionId: string, now = new Date().toISOString()): { removedFlowId: string | null; changed: boolean } {
  assertTarget(target);
  assertSuggestionId(suggestionId);
  return withOverlayLock(target, () => {
    const o = readOverlay(target) ?? emptyOverlay(target, now);
    const removed = o.acceptedFlows.find((f) => f.fromSuggestion === suggestionId) ?? null;
    if (removed === null && o.suggestionStatus[suggestionId]?.status === 'rejected') return { removedFlowId: null, changed: false };
    const suggestionStatus = { ...o.suggestionStatus, [suggestionId]: { status: 'rejected' as const, priority: null, at: now } };
    if (Object.keys(suggestionStatus).length > MAX_OVERLAY_ENTRIES) throw new OverlayError(`the overlay holds at most ${MAX_OVERLAY_ENTRIES} suggestion statuses`);
    writeOverlay({ ...o, acceptedFlows: o.acceptedFlows.filter((f) => f !== removed), suggestionStatus }, now);
    return { removedFlowId: removed?.id ?? null, changed: true };
  });
}

/** A rename the overlay refuses for a reason other than input shape: the id is unknown ('not-found') or taken / rated ('invalid-config'). */
export class RenameRefusedError extends OverlayError {
  constructor(readonly reason: 'not-found' | 'taken' | 'rated', message: string) {
    super(message);
  }
}

/**
 * Renames accepted flow `oldId` of the overlay of `target` to `newId`, inside withOverlayLock (C6
 * rename rule): `newId` must pass newFlowIdError and be unused by `fileFlowIds` (the tracked measure
 * config's flows) and by the overlay's other accepted flows; `isRated(oldId)` (the ratings check,
 * run inside the lock) must be false. fromSuggestion, priority and acceptedAt are kept;
 * suggestionStatus is unchanged. Throws RenameRefusedError ('not-found' for no flow `oldId`, 'taken',
 * 'rated') or OverlayError for a malformed id.
 */
export function renameAcceptedFlow(
  target: string, oldId: string, newId: string,
  o: { fileFlowIds: ReadonlySet<string>; isRated: (flowId: string) => boolean },
  now = new Date().toISOString(),
): FlowDecl['id'] {
  assertTarget(target);
  if (typeof oldId !== 'string' || oldId.startsWith('auto:') || oldId.length > FLOW_ID_MAX || !FLOW_ID_RE.test(oldId)) {
    throw new OverlayError(`only an accepted flow can be renamed: ${JSON.stringify(String(oldId).slice(0, 80))} is not a declared flow id (auto: flows are never renamed)`);
  }
  const why = newFlowIdError(newId);
  if (why !== null) throw new OverlayError(why);
  return withOverlayLock(target, () => {
    const ov = readOverlay(target);
    const i = ov?.acceptedFlows.findIndex((f) => f.id === oldId) ?? -1;
    if (ov === null || i < 0) throw new RenameRefusedError('not-found', `no accepted flow ${oldId} in the overlay of ${target}`);
    if (newId === oldId) return newId;
    if (o.fileFlowIds.has(newId) || ov.acceptedFlows.some((f) => f.id === newId)) {
      throw new RenameRefusedError('taken', `flow id ${newId} is already used by ${o.fileFlowIds.has(newId) ? 'the measure config' : 'another accepted flow'} of ${target}`);
    }
    if (o.isRated(oldId)) throw new RenameRefusedError('rated', `flow ${oldId} is referenced by a rating (ARIADNE_HOME/ratings/${target}.jsonl): a rated flow keeps its id`);
    writeOverlay({ ...ov, acceptedFlows: ov.acceptedFlows.map((f, j) => (j === i ? { ...f, id: newId } : f)) }, now);
    return newId;
  });
}
