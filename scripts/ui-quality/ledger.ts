// The spend ledger of plan ui-quality-passes (contract C14 as changed by audit finding MAJ-4; story
// proof-grade-home). It reserves, settles and sums vision spend, and writes the ledger's committed copy.
//
//   node --import tsx scripts/ui-quality/ledger.ts sum     print the ledger sum (USD) on stdout
//   node --import tsx scripts/ui-quality/ledger.ts check   exit 0 when a session could start (host file
//                                                          present, committed copy a subset of it)
//   node --import tsx scripts/ui-quality/ledger.ts copy    write docs/ui-quality/spend-ledger.jsonl from
//                                                          the host file (byte-identical)
//   node --import tsx scripts/ui-quality/ledger.ts init    create the host file (mode 0600, empty), only
//                                                          when it is missing AND the committed copy is
//                                                          empty, so a lost ledger never restarts the count
// Run every form through scripts/env.sh. The command line takes no path and no ceiling: the summed file is
// HOST_LEDGER and the limits come from scenarios/ui-quality/spend-limits.json only (no flag, no
// environment variable). Tests call the exported functions with a stand-in host path.
//
// The host file /pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl is the one ledger that is summed. It
// lies outside every git worktree, has mode 0600, is opened for append only and is written only here, under
// a kernel lock (flock) on <host>.lock (see withLock). One JSON line per phase of a session or smoke run,
// with exactly these keys, in this order:
//   schema 1 · ts (ISO 8601 UTC) · session_id · phase (reserved | settled | corrected) · story · kind (smoke |
//   calibration | judge) · provider · model · calls · input_tokens · output_tokens · usd · estimated
// Reserve, then settle: before its first vision call a run appends a `reserved` line; when it ends, however it
// ends, it appends a `settled` line with the same session_id and the measured figures. The sum is every settled
// line plus every reserved line with no settled line of the same session_id, so a run killed before it settles
// stays counted. `estimated` is true when the token counts did not come from a provider's reply; a settled such
// line's usd is calls x max_cost_per_call_usd, never 0 when calls is above 0. No line and no file stores a
// cumulative figure.
//
// Correct (ledger-correction, owner's go-ahead 2026-12-21): a session settled whole at the worst case although its
// session record holds the measured tokens of every finished invocation (a run cut short by a host pause, settled by
// `settle` and not `settleSplit`) is repriced once by `correct`. Under one lock it appends a `corrected` line of the
// session (estimated false, the settled line's tokens, calls = settled calls - worst calls, usd = priceOf those
// tokens) and, when worst calls > 0, the `reserved` and `settled` lines of `<session_id>-worst` at calls x max, the
// split settleSplit would have written. The sum then reads a corrected session's last `corrected` line instead of its
// `settled` lines. A correction never raises a session's charge, needs a listed price, and is refused for a one-run
// story (its chain readers count settled lines only).
//
// What a reservation holds (story ledger-reservation-rule, planner decision 32, ruling 4; calibration.md 10.5):
//   - A judge session (judge-session.ts walk, set, view and tile mode) reserves
//       usd = images x 1.5 x cost_per_image_usd x asks / settings.asks       (judgeReservationUsd)
//     where cost_per_image_usd is the calibrated judge's measured cost in scenarios/ui-quality/judge-settings.yaml
//     (USD 0.055717 at five asks) and images is every image invocation the session will make. The factor 1.5 is the
//     planner's proposal under decision 32, stated to the owner. The session stops itself, resumably, when its metered
//     spend would reach its own reservation, so it passes it by at most one invocation (the ceiling meter bounds that).
//     Its `reserved` line keeps `calls` = the worst-case calls (images x asks x 4 attempts) and `estimated: true`, with
//     0 < usd <= calls x max_cost_per_call_usd.
//   - The old rule, calls x max_cost_per_call_usd with calls = images x personas x asks x 4 attempts (USD 1.20 per image
//     at five asks), is SUPERSEDED for judge sessions. It still holds for a SimMan smoke run (kind smoke), the proof
//     session and a model listing, and it still prices every estimated settled line.
//
// Refusals throw LedgerError(rule): host-missing, host-not-regular, host-mode, host-in-worktree,
// copy-not-in-host, over-ceiling, bad-line (also: an estimated settled line whose usd is not calls x max, an
// estimated reserved line whose usd is 0 or above calls x max), bad-limits, lock-timeout, copy-not-empty (init),
// no-measured-cost (a judge reservation without a positive cost_per_image_usd), one-run-story, one-run-superseded,
// over-reservation (settleSplit: above the worst case of the calls a reservation names; correct: above the settled
// usd), no-settlement, not-estimated, corrected-twice, no-price (correct).
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync, constants, existsSync, fsyncSync, lstatSync, openSync, readFileSync, readSync, renameSync, statSync,
  writeFileSync, writeSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostRoot } from '../../src/host-root.mjs';

export const HOST_LEDGER = join(hostRoot(), 'shared/ariadne/ui-quality/spend-ledger.jsonl');
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LIMITS_REL = 'scenarios/ui-quality/spend-limits.json';
export const COPY_REL = 'docs/ui-quality/spend-ledger.jsonl';
/** Attempts per ask a worst case allows for (one call and three retries). */
export const ATTEMPTS = 4;
/** [ledger-reservation-rule] The factor on the measured cost per image a judge session reserves (planner decision 32, ruling 4: the planner's proposal, stated to the owner). */
export const RESERVATION_FACTOR = 1.5;

export const LINE_KEYS = [
  'schema', 'ts', 'session_id', 'phase', 'story', 'kind', 'provider', 'model', 'calls', 'input_tokens',
  'output_tokens', 'usd', 'estimated',
] as const;
export const KINDS = ['smoke', 'calibration', 'judge'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Published prices in USD per 1M tokens, read 2026-12-02 (Anthropic: platform.claude.com/docs/en/about-claude/
 * pricing; Google: aistudio.google.com/docs/pricing and /docs/deprecations, where gemini-2.5-flash is routed
 * to gemini-3.5-flash-lite from 2026-12-01 and billed at its rates). Output prices include thinking tokens.
 * A model that is not listed is costed as estimated (calls x max_cost_per_call_usd).
 *
 * Validity [calibration-run review nit 8]: `valid_until` is the last UTC day a price holds (null: no change was
 * published when it was read). A reservation for a model on a later day is refused (rule price-expired), and priceOf
 * refuses to cost a call after it, so a session is never settled at an old price; the entry is updated first.
 */
export interface Price { input: number; output: number; as_of: string; valid_until: string | null }
export const PRICES: Readonly<Record<string, Price>> = {
  'gemini-2.5-flash': { input: 0.3, output: 2.5, as_of: '2026-12-02', valid_until: null },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5, as_of: '2026-12-02', valid_until: null },
  'claude-sonnet-4-6': { input: 3, output: 15, as_of: '2026-12-02', valid_until: null },
  // calibration-run, read 2026-12-03 (docs/ui-quality/proof.md, addendum 2026-12-03): Gemini API paid tier, Claude
  // API base prices (Haiku 5.5 for prompts up to 100,000 tokens). Output prices include thinking tokens.
  'gemini-4-carbon': { input: 4, output: 20, as_of: '2026-12-03', valid_until: null },
  'gemini-4-neon': { input: 3, output: 15, as_of: '2026-12-03', valid_until: null },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5, as_of: '2026-12-03', valid_until: null },
  // Its price doubles on 2027-01-01 (1.50 / 7.50; docs/ui-quality/calibration.md, section 3).
  'gemini-3.8-flash': { input: 0.75, output: 3.75, as_of: '2026-12-03', valid_until: '2026-12-31' },
  'claude-opus-5-5': { input: 4, output: 20, as_of: '2026-12-03', valid_until: null },
  'claude-sonnet-5-5': { input: 2, output: 10, as_of: '2026-12-03', valid_until: null },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, as_of: '2026-12-03', valid_until: null },
};

/** Refuses (rule price-expired) when `model` has a listed price whose validity ended before the UTC day of `at`. */
export function checkPriceValid(model: string, at: Date = new Date()): void {
  const p = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (p?.valid_until != null && at.toISOString().slice(0, 10) > p.valid_until) {
    throw new LedgerError('price-expired', `the price of ${model} in ledger.ts holds until ${p.valid_until}; update it before a session on ${at.toISOString().slice(0, 10)}`);
  }
}

export interface Limits { schema: 1; ceiling_usd: number; max_cost_per_call_usd: number }
export interface LedgerLine {
  schema: 1; ts: string; session_id: string; phase: 'reserved' | 'settled' | 'corrected'; story: string; kind: Kind;
  provider: string; model: string; calls: number; input_tokens: number; output_tokens: number; usd: number;
  estimated: boolean;
}
/** Where the ledger lives: the host file, and the checkout whose limits file and committed copy are used. */
export interface LedgerPaths { host: string; repoRoot: string }
export const PRODUCTION: LedgerPaths = { host: HOST_LEDGER, repoRoot: REPO_ROOT };

export class LedgerError extends Error {
  constructor(readonly rule: string, message: string) {
    super(`ledger refused [${rule}]: ${message}`);
  }
}

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

/** The limits, from scenarios/ui-quality/spend-limits.json and nowhere else. */
export function readLimits(repoRoot: string): Limits {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(join(repoRoot, LIMITS_REL), 'utf8'));
  } catch {
    throw new LedgerError('bad-limits', `${LIMITS_REL} is missing or not JSON`);
  }
  const d = data as Record<string, unknown>;
  const keys = Object.keys(d ?? {}).sort().join(',');
  if (keys !== 'ceiling_usd,max_cost_per_call_usd,schema' || d.schema !== 1
    || typeof d.ceiling_usd !== 'number' || !(d.ceiling_usd > 0)
    || typeof d.max_cost_per_call_usd !== 'number' || !(d.max_cost_per_call_usd > 0)) {
    throw new LedgerError('bad-limits', `${LIMITS_REL} must be { schema: 1, ceiling_usd > 0, max_cost_per_call_usd > 0 }`);
  }
  return { schema: 1, ceiling_usd: d.ceiling_usd, max_cost_per_call_usd: d.max_cost_per_call_usd };
}

/** USD for measured tokens of `model`, or null when its price is not known. Refused after the price's validity. */
export function priceOf(model: string, inputTokens: number, outputTokens: number, at: Date = new Date()): number | null {
  const p = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (!p) return null;
  checkPriceValid(model, at);
  return round6((inputTokens * p.input + outputTokens * p.output) / 1e6);
}

/** Parse one line, refusing anything but the exact C14 shape. */
export function parseLine(text: string): LedgerLine {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new LedgerError('bad-line', 'a ledger line is not JSON');
  }
  const keys = Object.keys(v);
  if (keys.length !== LINE_KEYS.length || keys.some((k, i) => k !== LINE_KEYS[i])) {
    throw new LedgerError('bad-line', `a ledger line must have exactly ${LINE_KEYS.join(', ')}`);
  }
  const ok = v.schema === 1 && typeof v.ts === 'string' && !Number.isNaN(Date.parse(v.ts))
    && typeof v.session_id === 'string' && v.session_id.length > 0
    && (v.phase === 'reserved' || v.phase === 'settled' || v.phase === 'corrected') && typeof v.story === 'string'
    && KINDS.includes(v.kind as Kind) && typeof v.provider === 'string' && typeof v.model === 'string'
    && isCount(v.calls) && isCount(v.input_tokens) && isCount(v.output_tokens)
    && typeof v.usd === 'number' && v.usd >= 0 && typeof v.estimated === 'boolean';
  if (!ok) throw new LedgerError('bad-line', 'a ledger line has a field of the wrong type');
  return v as unknown as LedgerLine;
}

/**
 * The sum: settled lines, plus reserved lines with no settled line of their session. A session with a `corrected`
 * line counts its last corrected line instead of its settled lines.
 */
export function sumLines(lines: readonly LedgerLine[], excludeSession?: string): number {
  const settled = new Set(lines.filter((l) => l.phase === 'settled').map((l) => l.session_id));
  const corrected = new Map<string, LedgerLine>();
  for (const l of lines) if (l.phase === 'corrected') corrected.set(l.session_id, l);
  let total = 0;
  for (const l of lines) {
    if (l.session_id === excludeSession) continue;
    if (corrected.has(l.session_id)) continue;
    if (l.phase === 'settled' || (l.phase === 'reserved' && !settled.has(l.session_id))) total += l.usd;
  }
  for (const [id, l] of corrected) if (id !== excludeSession) total += l.usd;
  return round6(total);
}

function insideGitWorktree(dir: string): boolean {
  try {
    const out = execFileSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    });
    return out.trim() === 'true';
  } catch {
    return false;
  }
}

/** `file` is ignored by the git worktree it lies in (`git check-ignore` exits 0), so it cannot be committed by mistake. */
function ignoredByWorktree(file: string): boolean {
  try {
    execFileSync('git', ['-C', dirname(file), 'check-ignore', '-q', '--', file], {
      stdio: 'ignore', env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * A host file inside a git worktree is refused unless that worktree ignores it. On a machine without
 * /pantheon the host root is <repo>/.scratch/host (src/host-root.mjs), which .gitignore covers.
 */
export function hostInWorktree(host: string): boolean {
  return insideGitWorktree(dirname(host)) && !ignoredByWorktree(host);
}

/** Check the host file: present, a regular file (not a link), mode 0600, outside every git worktree or ignored by it. */
export function checkHost(host: string): void {
  if (!existsSync(host)) throw new LedgerError('host-missing', `the host ledger ${host} is missing; a missing ledger never starts a fresh count`);
  const st = lstatSync(host);
  if (!st.isFile()) throw new LedgerError('host-not-regular', `${host} is not a regular file`);
  if ((st.mode & 0o777) !== 0o600) throw new LedgerError('host-mode', `${host} must have mode 0600`);
  if (hostInWorktree(host)) throw new LedgerError('host-in-worktree', `${host} lies inside a git worktree that does not ignore it`);
}

function rawLines(file: string): string[] {
  return readFileSync(file, 'utf8').split('\n').filter((l) => l.length > 0);
}

/**
 * Read and parse the host file (after checkHost). With `limits`, an estimated settled line must carry
 * usd = calls x max_cost_per_call_usd (so it is never 0 when calls is above 0). An estimated reserved line carries
 * either that (the worst-case rule) or, since ledger-reservation-rule, a judge session's reservation by the measured
 * cost per image, which lies under it: so it must be above 0 and at most calls x max_cost_per_call_usd. A change of
 * max_cost_per_call_usd is an owner's commit, and the lines written before it then read as refused: that
 * change has to come with a note of how older lines are read.
 */
export function readHost(host: string, limits?: Limits): LedgerLine[] {
  checkHost(host);
  const lines = rawLines(host).map(parseLine);
  if (limits) {
    for (const [i, l] of lines.entries()) {
      if (l.phase === 'corrected') {
        const prior = lines.slice(0, i).find((p) => p.session_id === l.session_id && p.phase === 'settled');
        if (l.estimated || !prior || l.usd > prior.usd + 1e-9 || l.input_tokens !== prior.input_tokens || l.output_tokens !== prior.output_tokens) {
          throw new LedgerError('bad-line', 'a corrected line must be measured, follow a settled line of its session with the same tokens, and not raise its usd');
        }
        continue;
      }
      if (!l.estimated) continue;
      const worst = round6(l.calls * limits.max_cost_per_call_usd);
      const exact = Math.abs(l.usd - worst) <= 1e-9;
      if (l.phase === 'settled' && !exact) {
        throw new LedgerError('bad-line', 'an estimated ledger line\'s usd is not calls x max_cost_per_call_usd');
      }
      if (l.phase === 'reserved' && !exact && !(l.calls > 0 && l.usd > 0 && l.usd <= worst + 1e-9)) {
        throw new LedgerError('bad-line', 'an estimated reserved line\'s usd is not calls x max_cost_per_call_usd, nor a judge reservation above 0 and under it');
      }
    }
  }
  return lines;
}

/** The committed copy in `repoRoot` may hold only lines the host file holds. */
export function checkCopy(paths: LedgerPaths): void {
  const copy = join(paths.repoRoot, COPY_REL);
  if (!existsSync(copy)) return;
  const host = new Set(rawLines(paths.host));
  for (const line of rawLines(copy)) {
    if (!host.has(line)) throw new LedgerError('copy-not-in-host', `${COPY_REL} holds a line the host ledger lacks`);
  }
}

// ------------------------------------------------------------------------------------------ the lock

/** util-linux flock(1). */
export const FLOCK = '/usr/bin/flock';

/**
 * Run `fn` holding an exclusive kernel lock (flock) on <host>.lock, on a descriptor this process owns: the
 * runner opens the lock file, and `flock -x -w <s> 3` is started with that descriptor as its fd 3, takes the
 * lock on the shared open file description and exits. The lock then stays with the runner's descriptor:
 * nothing another process does (killing a helper included) releases it, only closing the descriptor, which
 * withLock does after `fn`, or the runner's own death. The descriptor is opened close-on-exec, so no child
 * the runner starts inherits it. The lock file's content is never read, so a stale or planted lock file is
 * never "taken over".
 */
export function withLock<T>(host: string, fn: () => T, timeoutMs = 30_000): T {
  const lock = `${host}.lock`;
  const fd = openSync(lock, constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    const r = spawnSync(FLOCK, ['-x', '-w', String(Math.ceil(timeoutMs / 1000)), '3'], {
      stdio: ['ignore', 'ignore', 'ignore', fd], env: { PATH: '/usr/bin:/bin' }, timeout: timeoutMs + 5_000,
    });
    if (r.status !== 0) throw new LedgerError('lock-timeout', `could not take ${lock}`);
    return fn();
  } finally {
    closeSync(fd);
  }
}

function appendLine(host: string, line: LedgerLine): void {
  let text = `${JSON.stringify(line, LINE_KEYS as unknown as string[])}\n`;
  parseLine(text.trim());
  // A file whose last line lacks its newline (a write cut short) gets one first, so lines never join.
  const size = statSync(host).size;
  if (size > 0) {
    const last = Buffer.alloc(1);
    const rfd = openSync(host, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      readSync(rfd, last, 0, 1, size - 1);
    } finally {
      closeSync(rfd);
    }
    if (last[0] !== 0x0a) text = `\n${text}`;
  }
  const fd = openSync(host, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// ------------------------------------------------------------------------------------------ the API

/**
 * [review round 3, R3-M1] Stories the owner allowed one run of (planner decision 23: flayr is judged once). Their
 * lines are written only by a session that passes the story's one-run guard (judge-session.ts tile mode): any other
 * reservation labelled with them would use up the one run. Reopening a story is the owner's decision and a code change.
 * [ledger-reservation-rule] Planner decision 32, ruling 6: flayr-judge-once is superseded by flayr-full; the one-run
 * rule moves to the new label. No session ever ran under the old label (the ledger holds none of it).
 */
export const ONE_RUN_STORIES: readonly string[] = ['flayr-full'];
export const oneRunWords = (story: string): string =>
  `story ${story} is judged once (planner decision 23, the owner's "judge once"): only its own guarded session (judge-session.ts --tiles) may write a line of it, so no other session, smoke run or model listing may be labelled with it. Use another --story. Reopening it is the owner's decision, recorded by the planner, and needs a change to this code`;
/** [ledger-reservation-rule] One-run labels that were superseded, and their successor: they can reserve and settle nothing. */
export const SUPERSEDED_STORIES: Readonly<Record<string, string>> = { 'flayr-judge-once': 'flayr-full' };
export const isSuperseded = (story: string): boolean => Object.hasOwn(SUPERSEDED_STORIES, story);
export const supersededWords = (story: string): string =>
  `story ${story} is superseded by ${SUPERSEDED_STORIES[story] ?? '?'} (planner decision 32): no line may be written under the old label; its one run belongs to ${SUPERSEDED_STORIES[story] ?? '?'}`;
/** [triage-and-judge review F3] Stories that spend USD 0 under planner decision 32: no reservation, key or ledger line. */
export const NO_CALL_STORIES: readonly string[] = [
  'triage-and-judge',
  'ledger-reservation-rule',
  'check-stored-rules',
  'check-live-rules',
  'quality-facts-collector',
  'viewer-findings',
  'baseline-full-capture',
  'roster-full-act-scenarios',
  'code-calibration',
];
export const isNoCallStory = (story: string): boolean => NO_CALL_STORIES.includes(story);
export const noCallWords = (story: string): string =>
  `story ${story} makes no paid model calls (planner decision 32): no reservation, key resolution or ledger line is permitted under this story label`;

/** Per-size measured rates from docs/ui-quality/calibration.md section 10.1 at 5 asks (USD per image). */
export const SIZE_RATES_USD: Readonly<Record<string, number>> = {
  desktop: 0.0515,
  phone: 0.0682,
  mobile: 0.0682,
  tablet: 0.0682,
};
/** Measured calibration-set mean rate (calibration.md 10.1, 55 images at 5 asks). */
export const CALIBRATION_SET_RATE_USD = 0.055717;
/** Decision 32 story stop lines (USD per session, before failure allowance). */
export const STORY_STOP_LINES_USD: Readonly<Record<string, number>> = {
  'baseline-first-grade': 6.50,
  'e2e-self-grade': 7.50,
  'e2e-public-sample': 14.00,
  'regrade-round-1': 6.50,
  'final-grade-scorecard': 6.50,
  'flayr-full': 35.00,
};

export function sizeRateUsd(name: string, width?: number): number {
  if (Object.hasOwn(SIZE_RATES_USD, name)) return SIZE_RATES_USD[name]!;
  return width !== undefined && width >= 1024 ? SIZE_RATES_USD.desktop! : SIZE_RATES_USD.phone!;
}

/**
 * [triage-and-judge review 2, finding 5] Decision 32's dry projection of the images a session is about to judge: the
 * calibration set's images at its mean rate, every other at its size's, scaled by asks / 5; no failure allowance.
 */
export function dryProjectionUsd(images: readonly { calibration: boolean; size: string; width?: number }[], asks: number): number {
  const usd = images.reduce((sum, i) => sum + (i.calibration ? CALIBRATION_SET_RATE_USD : sizeRateUsd(i.size, i.width)), 0) * asks / 5;
  return Math.round(usd * 100) / 100;
}

/** Why a session of `story` projected at `projectedUsd` may not start, or null. Stories with no stop line have none. */
export function stopLineWords(story: string, projectedUsd: number): string | null {
  const line = Object.hasOwn(STORY_STOP_LINES_USD, story) ? STORY_STOP_LINES_USD[story]! : null;
  if (line === null || projectedUsd <= line + 1e-9) return null;
  return `story ${story}: the dry projection of this session, USD ${projectedUsd.toFixed(2)}, is over its stop line of USD ${line.toFixed(2)} (planner decision 32): the story stops for the planner before any call`;
}

/**
 * [ledger-reservation-rule] The one reservation rule of a judge session (planner decision 32, ruling 4):
 * images x RESERVATION_FACTOR x cost_per_image_usd x asks / settings.asks, to the micro-dollar. `settings` is
 * judge-settings.yaml (its measured cost per image and the asks it was measured at). Refused (no-measured-cost)
 * when the cost is null, not a finite number or not above 0, and (bad-line) for a count that is not a whole number
 * above 0. judge-session.ts (walk, set, view and tile mode) and flayr-tiles.ts gateFigures use it; nothing else
 * computes a judge reservation.
 */
export function judgeReservationUsd(images: number, asks: number, settings: { cost_per_image_usd: number | null; asks: number }): number {
  const c = settings.cost_per_image_usd;
  if (typeof c !== 'number' || !Number.isFinite(c) || !(c > 0)) {
    throw new LedgerError('no-measured-cost', 'scenarios/ui-quality/judge-settings.yaml records no positive measured cost_per_image_usd, so a judge session cannot reserve (calibration-run measures it; planner decision 32, ruling 4)');
  }
  if (!Number.isInteger(images) || images < 1 || !Number.isInteger(asks) || asks < 1 || !Number.isInteger(settings.asks) || settings.asks < 1) {
    throw new LedgerError('bad-line', 'a judge reservation needs whole numbers of images, asks and settings asks above 0');
  }
  return round6(images * RESERVATION_FACTOR * c * asks / settings.asks);
}

export interface ReserveRequest {
  story: string; kind: Kind; provider: string; model: string; calls: number; sessionId?: string;
  /** [ledger-reservation-rule] A judge session: usd = judgeReservationUsd(images, asks, settings); `calls` stays the worst-case calls. */
  perImage?: { images: number; asks: number; settings: { cost_per_image_usd: number | null; asks: number } };
}
export interface Reservation { session_id: string; line: LedgerLine; others: number; limits: Limits }

/** A fresh session id: <story>-<UTC stamp>-<8 hex>. */
export function newSessionId(story: string): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  return `${story}-${stamp}-${randomBytes(4).toString('hex')}`;
}

/** The sum of the host ledger, with the committed copy checked against it, under the lock. */
export function ledgerSum(paths: LedgerPaths, excludeSession?: string): number {
  const limits = readLimits(paths.repoRoot);
  return withLock(paths.host, () => {
    const lines = readHost(paths.host, limits);
    checkCopy(paths);
    return sumLines(lines, excludeSession);
  });
}

/**
 * Under the lock: refuse a missing host file, a copy with a line the host lacks, or a sum plus this
 * reservation over the ceiling; otherwise append the `reserved` line. Its usd is a judge session's
 * judgeReservationUsd when `perImage` is given (ledger-reservation-rule), else calls x max_cost_per_call_usd (smoke
 * runs, the proof session, model listings). `guard`, when given, reads the lines under the same lock and throws to
 * refuse (the one-run rule of flayr-full, review round 2 R2-M1: the check and the reservation are one step, so two
 * sessions cannot both pass it).
 */
export function reserve(paths: LedgerPaths, req: ReserveRequest, guard?: (lines: readonly LedgerLine[]) => void): Reservation {
  const limits = readLimits(paths.repoRoot);
  if (!isCount(req.calls) || req.calls < 1) throw new LedgerError('bad-line', 'a reservation needs a whole number of calls above 0');
  // [ledger-reservation-rule] A superseded one-run label reserves nothing, guarded or not.
  if (isSuperseded(req.story)) throw new LedgerError('one-run-superseded', supersededWords(req.story));
  // [triage-and-judge review F3] A decision-32 no-call story reserves nothing in any mode.
  if (isNoCallStory(req.story)) throw new LedgerError('no-call-story', noCallWords(req.story));
  // [R3-M1] One central rule: a one-run story is reserved only with its guard.
  if (ONE_RUN_STORIES.includes(req.story) && guard === undefined) throw new LedgerError('one-run-story', oneRunWords(req.story));
  checkPriceValid(req.model);
  const worst = round6(req.calls * limits.max_cost_per_call_usd);
  const usd = req.perImage ? judgeReservationUsd(req.perImage.images, req.perImage.asks, req.perImage.settings) : worst;
  if (usd > worst + 1e-9) throw new LedgerError('bad-line', `a judge reservation of USD ${usd.toFixed(6)} is above its worst case of USD ${worst.toFixed(6)} (${req.calls} calls x max_cost_per_call_usd)`);
  return withLock(paths.host, () => {
    const lines = readHost(paths.host, limits);
    checkCopy(paths);
    guard?.(lines);
    const others = sumLines(lines);
    if (others + usd > limits.ceiling_usd) {
      throw new LedgerError('over-ceiling', `ledger ${others.toFixed(6)} + reservation ${usd.toFixed(6)} exceeds the ceiling ${limits.ceiling_usd}`);
    }
    const line: LedgerLine = {
      schema: 1, ts: new Date().toISOString(), session_id: req.sessionId ?? newSessionId(req.story), phase: 'reserved',
      story: req.story, kind: req.kind, provider: req.provider, model: req.model, calls: req.calls,
      input_tokens: 0, output_tokens: 0, usd, estimated: true,
    };
    appendLine(paths.host, line);
    return { session_id: line.session_id, line, others, limits };
  });
}

export interface Measured {
  story: string; kind: Kind; provider: string; model: string; calls: number; input_tokens: number;
  output_tokens: number; estimated: boolean; usd?: number;
}

/** The usd a measured line carries: estimated → calls x max; otherwise the given usd (from priceOf). */
export function measuredUsd(m: Measured, limits: Limits): number {
  if (m.estimated || m.usd === undefined) return round6(m.calls * limits.max_cost_per_call_usd);
  return round6(m.usd);
}

/** Append the `settled` line of `sessionId`, under the lock. */
export function settle(paths: LedgerPaths, sessionId: string, m: Measured): LedgerLine {
  const limits = readLimits(paths.repoRoot);
  const estimated = m.estimated || m.usd === undefined;
  const line: LedgerLine = {
    schema: 1, ts: new Date().toISOString(), session_id: sessionId, phase: 'settled', story: m.story,
    kind: m.kind, provider: m.provider, model: m.model, calls: m.calls, input_tokens: m.input_tokens,
    output_tokens: m.output_tokens, usd: measuredUsd(m, limits), estimated,
  };
  // [ledger-reservation-rule] A superseded one-run label settles nothing (it can have no reservation).
  if (isSuperseded(m.story)) throw new LedgerError('one-run-superseded', supersededWords(m.story));
  if (isNoCallStory(m.story)) throw new LedgerError('no-call-story', noCallWords(m.story));
  return withLock(paths.host, () => {
    checkHost(paths.host);
    // [R3-M1] A one-run story's settlement only for a reservation of it (written under its guard).
    if (ONE_RUN_STORIES.includes(m.story) && !readHost(paths.host, limits).some((l) => l.session_id === sessionId && l.phase === 'reserved' && l.story === m.story)) {
      throw new LedgerError('one-run-story', `${sessionId} has no reservation of ${m.story}: ${oneRunWords(m.story)}`);
    }
    appendLine(paths.host, line);
    return line;
  });
}

/**
 * [flayr-judge-once review M4] Settles a session whose invocations were partly measured and partly charged at the worst
 * case (a failed or interrupted invocation), without pricing the measured part at the worst case too. Under one lock
 * it appends: the `settled` line of `sessionId` for the measured part (estimated only when a measured part had no
 * known price, then at calls x max as every estimated line is), and, when `worstCalls` > 0, a `reserved` and a
 * `settled` line of `<sessionId>-worst` for the worst-case calls (estimated, calls x max). The two parts together never
 * pass the worst case of every call the reservation names (its `calls` x max_cost_per_call_usd); nothing is written
 * otherwise. For a reservation by the old rule that is its usd, as before. A reservation by the measured cost per
 * image (ledger-reservation-rule) lies under it, and its session may settle above it: it stops itself before an
 * invocation its metered spend would take past it, so it passes it by one invocation at most, and a run settled from
 * its folder charges every invocation it cannot verify at the worst case. Refusing such a settlement would leave only
 * the smaller reservation counted, so the bound is the session's whole worst case.
 * Every line keeps C14's shape and the rule that an estimated line's usd is calls x max_cost_per_call_usd.
 */
export function settleSplit(paths: LedgerPaths, sessionId: string, measured: Measured, worstCalls: number): LedgerLine[] {
  const limits = readLimits(paths.repoRoot);
  if (isSuperseded(measured.story)) throw new LedgerError('one-run-superseded', supersededWords(measured.story));
  if (isNoCallStory(measured.story)) throw new LedgerError('no-call-story', noCallWords(measured.story));
  if (!isCount(worstCalls)) throw new LedgerError('bad-line', 'worst-case calls are a whole number');
  const mEstimated = measured.estimated || measured.usd === undefined;
  const ts = new Date().toISOString();
  const base = { schema: 1 as const, story: measured.story, kind: measured.kind, provider: measured.provider, model: measured.model };
  const m: LedgerLine = {
    ...base, ts, session_id: sessionId, phase: 'settled', calls: measured.calls, input_tokens: measured.input_tokens,
    output_tokens: measured.output_tokens, usd: measuredUsd(measured, limits), estimated: mEstimated,
  } as LedgerLine;
  const worstUsd = round6(worstCalls * limits.max_cost_per_call_usd);
  const w = (phase: 'reserved' | 'settled'): LedgerLine => ({
    ...base, ts, session_id: `${sessionId}-worst`, phase, calls: worstCalls, input_tokens: 0, output_tokens: 0, usd: worstUsd, estimated: true,
  } as LedgerLine);
  // C14's key order.
  const ordered = (l: LedgerLine): LedgerLine => Object.fromEntries(LINE_KEYS.map((k) => [k, (l as unknown as Record<string, unknown>)[k]])) as unknown as LedgerLine;
  return withLock(paths.host, () => {
    const lines = readHost(paths.host, limits);
    const reserved = lines.find((l) => l.session_id === sessionId && l.phase === 'reserved');
    if (!reserved) throw new LedgerError('no-reservation', `${sessionId} has no reserved line`);
    if (lines.some((l) => (l.session_id === sessionId || l.session_id === `${sessionId}-worst`) && l.phase === 'settled')) throw new LedgerError('settled-twice', `${sessionId} is settled already`);
    const bound = Math.max(reserved.usd, round6(reserved.calls * limits.max_cost_per_call_usd));
    if (m.usd + worstUsd > bound + 1e-9) throw new LedgerError('over-reservation', `${sessionId}: settling USD ${(m.usd + worstUsd).toFixed(6)} would pass ${bound > reserved.usd ? `the worst case USD ${bound.toFixed(6)} of the ${reserved.calls} calls its reservation names` : `its reservation USD ${reserved.usd.toFixed(6)}`}`);
    const out = [ordered(m), ...(worstCalls > 0 ? [ordered(w('reserved')), ordered(w('settled'))] : [])];
    for (const l of out) appendLine(paths.host, l);
    return out;
  });
}

/**
 * [ledger-correction] Reprice a session settled whole at the worst case from its measured tokens (see the header):
 * `worstCalls` are the calls of invocations with no measured usage (charged at calls x max as `<sessionId>-worst`).
 * Refused unless the session has exactly one settled line, estimated, with tokens, a listed price, no correction yet,
 * and the repriced total does not pass the settled usd.
 */
export function correct(paths: LedgerPaths, sessionId: string, worstCalls: number): LedgerLine[] {
  const limits = readLimits(paths.repoRoot);
  if (!isCount(worstCalls)) throw new LedgerError('bad-line', 'worst-case calls are a whole number');
  const ordered = (l: LedgerLine): LedgerLine => Object.fromEntries(LINE_KEYS.map((k) => [k, (l as unknown as Record<string, unknown>)[k]])) as unknown as LedgerLine;
  return withLock(paths.host, () => {
    const lines = readHost(paths.host, limits);
    checkCopy(paths);
    const settled = lines.filter((l) => l.session_id === sessionId && l.phase === 'settled');
    if (settled.length !== 1) throw new LedgerError('no-settlement', `${sessionId} has ${settled.length} settled lines, not one`);
    const s = settled[0]!;
    if (ONE_RUN_STORIES.includes(s.story)) throw new LedgerError('one-run-story', `${s.story} is not corrected here: ${oneRunWords(s.story)}`);
    if (!s.estimated) throw new LedgerError('not-estimated', `${sessionId} was settled at measured cost already`);
    if (lines.some((l) => l.session_id === sessionId && l.phase === 'corrected') || lines.some((l) => l.session_id === `${sessionId}-worst`)) {
      throw new LedgerError('corrected-twice', `${sessionId} is corrected already`);
    }
    if (worstCalls > s.calls || s.input_tokens < 1 || s.output_tokens < 1) throw new LedgerError('bad-line', `${sessionId}: no measured tokens, or more worst-case calls than it settled`);
    const usd = priceOf(s.model, s.input_tokens, s.output_tokens, new Date(s.ts));
    if (usd === null) throw new LedgerError('no-price', `${s.model} has no listed price`);
    const worstUsd = round6(worstCalls * limits.max_cost_per_call_usd);
    if (usd + worstUsd > s.usd + 1e-9) throw new LedgerError('over-reservation', `${sessionId}: the correction USD ${(usd + worstUsd).toFixed(6)} would raise its settled USD ${s.usd.toFixed(6)}`);
    const ts = new Date().toISOString();
    const base = { schema: 1 as const, ts, story: s.story, kind: s.kind, provider: s.provider, model: s.model };
    const out: LedgerLine[] = [ordered({ ...base, session_id: sessionId, phase: 'corrected', calls: s.calls - worstCalls, input_tokens: s.input_tokens, output_tokens: s.output_tokens, usd, estimated: false })];
    if (worstCalls > 0) {
      for (const phase of ['reserved', 'settled'] as const) {
        out.push(ordered({ ...base, session_id: `${sessionId}-worst`, phase, calls: worstCalls, input_tokens: 0, output_tokens: 0, usd: worstUsd, estimated: true }));
      }
    }
    for (const l of out) appendLine(paths.host, l);
    return out;
  });
}

/** Write docs/ui-quality/spend-ledger.jsonl as a byte copy of the host file. */
export function writeCopy(paths: LedgerPaths): void {
  withLock(paths.host, () => {
    checkHost(paths.host);
    const bytes = readFileSync(paths.host);
    rawLines(paths.host).forEach(parseLine);
    const copy = join(paths.repoRoot, COPY_REL);
    writeFileSync(`${copy}.tmp`, bytes, { mode: 0o644 });
    renameSync(`${copy}.tmp`, copy);
  });
}

/** Create the host file, empty and 0600, only when it is missing and the committed copy is empty. */
export function initHost(paths: LedgerPaths): void {
  const copy = join(paths.repoRoot, COPY_REL);
  if (existsSync(paths.host)) {
    checkHost(paths.host);
    return;
  }
  if (existsSync(copy) && statSync(copy).size > 0) {
    throw new LedgerError('copy-not-empty', `${COPY_REL} has lines, so the host ledger existed; restore it instead of starting a fresh count`);
  }
  const fd = openSync(paths.host, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  closeSync(fd);
  checkHost(paths.host);
}

export function main(argv: readonly string[], paths: LedgerPaths = PRODUCTION): number {
  const usage = 'usage: ledger.ts sum | check | copy | init | correct <session_id> <worst_calls>';
  if (argv[0] === 'correct') {
    if (argv.length !== 3 || !/^\d+$/.test(argv[2] ?? '')) {
      console.error(usage);
      return 2;
    }
    try {
      for (const l of correct(paths, argv[1]!, Number(argv[2]))) console.log(JSON.stringify(l));
      return 0;
    } catch (e) {
      console.error(e instanceof LedgerError ? e.message : `ledger: ${(e as Error).message}`);
      return 1;
    }
  }
  if (argv.length !== 1) {
    console.error(usage);
    return 2;
  }
  try {
    switch (argv[0]) {
      case 'sum':
        console.log(ledgerSum(paths).toFixed(6));
        return 0;
      case 'check':
        ledgerSum(paths);
        readLimits(paths.repoRoot);
        console.error('ledger: a session could start');
        return 0;
      case 'copy':
        writeCopy(paths);
        console.error(`ledger: wrote ${COPY_REL}`);
        return 0;
      case 'init':
        initHost(paths);
        console.error(`ledger: ${paths.host} is present (mode 0600)`);
        return 0;
      default:
        console.error(usage);
        return 2;
    }
  } catch (e) {
    console.error(e instanceof LedgerError ? e.message : `ledger: ${(e as Error).message}`);
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  process.exitCode = main(process.argv.slice(2));
}

// ------------------------------------------------------------------------------------------ plausible usage

/** Fewest input tokens a call can carry: every smoke-run and judge call sends a screenshot (review round 2). */
export const MIN_INPUT_TOKENS_PER_CALL = 200;

/**
 * Why a child's reported usage cannot settle a ledger line, or null when it can (PR 4 review fix 1; shared by
 * simman-smoke.ts and judge-session.ts since the simman-pr5 review): counts that are not whole numbers of zero or
 * more, fewer calls than the work implies or more than the reservation allowed, calls with no input or output
 * tokens, fewer than MIN_INPUT_TOKENS_PER_CALL input tokens per first attempt, or (when the model has a price) a
 * cost above the reservation.
 *
 * `calls` counts every request (a judge report's calls + retries). `firstCalls`, when given, is how many of them
 * were first attempts (a judge report's `calls`): the input-token floor applies to those only, since a retry after
 * a 429 or a 5xx carries no billed tokens (simman-pr5 review round 2, nit 9). It must be a whole number from
 * min(1, calls) to calls. Without it every request counts toward the floor, as before.
 *
 * `minFirstCalls` and `maxFirstCalls` bound the first attempts by what the report itself shows (simman-pr6 review,
 * nit 2): every ask that got a valid score made a first attempt, so a judge report's `calls` is at least the number
 * of asks with any valid score, and at most `--asks`.
 */
export function usageProblem(
  u: { calls: number; input_tokens: number; output_tokens: number; firstCalls?: number },
  o: { minCalls: number; maxCalls: number; maxUsd: number; model: string | null; minFirstCalls?: number; maxFirstCalls?: number },
): string | null {
  for (const k of ['calls', 'input_tokens', 'output_tokens'] as const) {
    if (!Number.isSafeInteger(u[k]) || u[k] < 0) return `${k} is not a whole number of zero or more`;
  }
  const first = u.firstCalls ?? u.calls;
  if (!Number.isSafeInteger(first) || first > u.calls || first < Math.min(1, u.calls)) return 'first attempts is not a whole number from 1 to calls';
  if (u.calls < o.minCalls) return `fewer calls than the ${o.minCalls} its steps imply`;
  if (u.calls > o.maxCalls) return 'more calls than the reservation allowed';
  if (o.minFirstCalls !== undefined && !(first >= o.minFirstCalls)) return `fewer first attempts than the ${o.minFirstCalls} asks with a valid score`;
  if (o.maxFirstCalls !== undefined && !(first <= o.maxFirstCalls)) return `more first attempts than the ${o.maxFirstCalls} asks`;
  if (u.calls > 0 && (u.input_tokens < 1 || u.output_tokens < 1)) return 'calls with no input or output tokens';
  if (u.input_tokens < MIN_INPUT_TOKENS_PER_CALL * first) return `fewer than ${MIN_INPUT_TOKENS_PER_CALL} input tokens per call`;
  const usd = o.model === null ? null : priceOf(o.model, u.input_tokens, u.output_tokens);
  if (usd !== null && !(usd <= o.maxUsd)) return 'a cost above the reservation';
  return null;
}
