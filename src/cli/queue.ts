// `ariadne queue add|list|rm|run [--watch]` (crawl-run-queue, C9, C11). The queue itself is
// src/crawl/queue.ts. Every subcommand takes --json (one CliEnvelope on stdout).
//
// `queue add` validates the crawl part of its arguments with the one `ariadne crawl` validator
// (src/cli/crawl-args.ts), resolves the crawl set (--set <setId>, else a new 'pending' set from
// initCrawlSet), and writes the immutable QueueJob and its 'queued' JobStatus. Its parser is strict:
// an unknown option exits 2. SEC MOD-7: --source=ui (or ARIADNE_CALLER=ui) needs --max-chunks.
//
// ui-crawl-progress (planner decisions on its AC4 and AC5; this file belongs to crawl-run-queue). A
// job the UI creates (--source=ui or ARIADNE_CALLER=ui) names sets by id only, as Measure does:
// - --config, --measure-config, --priorities, --viewport and --viewports are refused (exit 2);
// - `--set=<id>` resumes that set with the config its set.json names (under the runs root);
// - `--from-set=<id>` starts a new set from that set's config and viewports (its set.json);
// - it is added under ARIADNE_HOME/queue/add.lock (the crawl lock's token pattern, src/lock.ts),
//   inside which the one-active-job-per-set rule and the MAX_UI_QUEUED limit are checked again
//   before anything is written, so concurrent UI requests cannot both enqueue (SEC MOD-7). Those
//   refusals are code 'running' (exit 1) with `data.reason`: 'set-active' (and the active job's
//   id), 'queue-full', or 'queue-busy' (another add held the lock past ADD_LOCK_WAIT_MS).
// `--from-set` is not UI-only: at the CLI it replaces --config and --viewports the same way.
import { parseArgs } from 'node:util';
import { ConfigError } from '../config.ts';
import { rmSync } from 'node:fs';
import { initCrawlSet, isSetId, readCrawlSetManifest, setDirFor, type CrawlSetManifest } from '../crawl/crawl-set.ts';
import { CrawlModeError } from '../crawl/frontier.ts';
import {
  addJob, listQueue, prepareCrawlSetChunk, QueueError, queueDir, removeJob, runWorker, waitingText, type QueueEntry, type QueueJob,
} from '../crawl/queue.ts';
import { acquireLock, LockError } from '../lock.ts';
import { ensurePrivateDir, homePath, runsRoot } from '../paths.ts';
import { canonicalCrawlArgv, CRAWL_OPTIONS, crawlConfigFor, CrawlUsageError, parseCrawlArgv, type CrawlOptionName } from './crawl-args.ts';
import { CliError, printEnvelope, type CliEnvelope } from './json.ts';

export const QUEUE_USAGE = `  ariadne queue add --config <file> [crawl options] [--set <setId>] [--repeat until-empty|once] [--max-chunks N]
                    [--source cli|ui] [--json]
  ariadne queue add --from-set <setId> [crawl options but --config/--viewports] ...   (a new set from that set's config and viewports)
                (a crawl-set-chunk job: each cycle runs one member for one session; --source ui needs --max-chunks)
  ariadne queue list [--json]
  ariadne queue rm [--json] [--] <job id>
  ariadne queue run [--watch] [--json]   (the one worker: scripts/env.sh npx ariadne queue run --watch)`;

const QUEUE_ONLY = {
  json: { type: 'boolean' },
  source: { type: 'string' },
  repeat: { type: 'string' },
  'max-chunks': { type: 'string' },
  set: { type: 'string' },
  'from-set': { type: 'string' },
} as const;

interface Out {
  json: boolean;
}

function fail(o: Out, code: CliError['code'], message: string, exit: number, jobId?: string): number {
  if (o.json) printEnvelope<never>({ ok: false, error: { code, message }, ...(jobId ? { jobId } : {}) });
  else console.error(message);
  return exit;
}

/** SEC MOD-7: no job is added from the UI while this many jobs are queued. */
export const MAX_UI_QUEUED = 10;
/** ARIADNE_HOME/queue/add.lock: held while a UI-created job is checked and written. */
export function queueAddLockPath(): string {
  return homePath('queue', 'add.lock');
}
/** How long a UI `queue add` waits for another one's add.lock before it answers 'running'. */
const ADD_LOCK_WAIT_MS = 15_000;
/** The crawl options a UI caller never passes: paths, and the viewports (a set names its own). */
const UI_REFUSED_OPTIONS: readonly CrawlOptionName[] = ['config', 'measure-config', 'priorities', 'viewport', 'viewports'];

/** Why a UI `queue add` was refused with 'running' (the envelope's `data.reason`). */
export type QueueAddRefusal = 'set-active' | 'queue-full' | 'queue-busy';

/**
 * The `--viewports` value that recreates a crawl set's viewports: a preset by its name, a `WxH` or
 * `WxH-touch` custom one as its `WxH[,touch]` spec, a config-named one by its name, an `auto` one by
 * its size (the breakpoints already picked).
 */
export function viewportSpecsOf(m: Pick<CrawlSetManifest, 'viewports'>): string {
  return m.viewports.map((v) => {
    if (v.source === 'auto') return `${v.width}x${v.height}${v.hasTouch ? ',touch' : ''}`;
    const wxh = /^(\d+x\d+)(-touch)?$/.exec(v.name);
    if (v.source === 'custom' && wxh) return `${wxh[1]}${wxh[2] ? ',touch' : ''}`;
    return v.name;
  }).join(',');
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Runs `fn` holding ARIADNE_HOME/queue/add.lock (acquireLock: exclusive create, a random token, a
 * stale holder taken over inside `<lock>.takeover`, released only while it still holds its token).
 * A live holder is waited for, up to ADD_LOCK_WAIT_MS; then null.
 */
async function withAddLock<T>(fn: () => Promise<T>): Promise<T | null> {
  ensurePrivateDir(queueDir());
  const deadline = Date.now() + ADD_LOCK_WAIT_MS;
  for (;;) {
    let release: () => void;
    try {
      release = acquireLock(queueAddLockPath(), `queue add pid ${process.pid}`);
    } catch (e) {
      if (!(e instanceof LockError)) throw e;
      if (Date.now() > deadline) return null;
      sleepSync(25 + Math.floor(Math.random() * 25));
      continue;
    }
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

/**
 * The SEC MOD-7 refusal of a UI-created job, from the queue as it is now (listQueue marks stale
 * running jobs crashed first, so a ghost never blocks): the queued or running job whose QueueJob
 * already names `setId`, or the first queued job when MAX_UI_QUEUED are queued. Null: it may be added.
 */
function uiQueueRefusal(setId: string | null): QueueAddResult | null {
  const entries = listQueue();
  if (setId !== null) {
    const same = entries.find((e) => (e.status.state === 'queued' || e.status.state === 'running') && e.job?.setId === setId);
    if (same) return refuseRunning('set-active', `crawl set ${setId} already has ${same.status.state} job ${same.status.id}`, same.status.id);
  }
  const queued = entries.filter((e) => e.status.state === 'queued');
  if (queued.length >= MAX_UI_QUEUED) return refuseRunning('queue-full', `queue full: ${queued.length} jobs are queued (limit ${MAX_UI_QUEUED} for jobs from the UI)`);
  return null;
}

/** What `queue add` answers: its exit code and its envelope (printed as JSON with --json). */
export interface QueueAddResult { exit: number; env: CliEnvelope<{ reason: QueueAddRefusal }> }

function refuse(code: CliError['code'], message: string, exit: number): QueueAddResult {
  return { exit, env: { ok: false, error: { code, message } } };
}

/** A SEC MOD-7 refusal: code 'running', exit 1, the reason in `data.reason`; `jobId` only for 'set-active'. */
function refuseRunning(reason: QueueAddRefusal, message: string, jobId?: string): QueueAddResult {
  return { exit: 1, env: { ok: false, error: { code: 'running', message }, data: { reason }, ...(jobId ? { jobId } : {}) } };
}

/**
 * `queue add <argv>` without printing: validates, resolves the set (creating a pending one unless
 * --set is given) and writes the QueueJob and its status. Refusals write nothing.
 */
export async function queueAdd(argv: string[]): Promise<QueueAddResult> {
  let values: Record<string, string | string[] | boolean | undefined>;
  try {
    ({ values } = parseArgs({ args: argv, options: { ...CRAWL_OPTIONS, ...QUEUE_ONLY }, strict: true, allowPositionals: false }));
  } catch (e) {
    return refuse('invalid-config', `${(e as Error).message}\nUsage:\n${QUEUE_USAGE}`, 2);
  }
  const source = (values.source as string | undefined) ?? 'cli';
  if (source !== 'cli' && source !== 'ui') return refuse('invalid-config', `--source must be cli or ui (got ${JSON.stringify(source)})`, 2);
  const createdBy: QueueJob['createdBy'] = source === 'ui' || process.env.ARIADNE_CALLER === 'ui' ? 'ui' : 'cli';
  const repeatFlag = (values.repeat as string | undefined) ?? 'until-empty';
  if (repeatFlag !== 'until-empty' && repeatFlag !== 'once') return refuse('invalid-config', `--repeat must be until-empty or once (got ${JSON.stringify(repeatFlag)})`, 2);
  const maxText = values['max-chunks'] as string | undefined;
  const maxChunks = maxText === undefined ? null : /^\d{1,9}$/.test(maxText) && Number(maxText) >= 1 ? Number(maxText) : Number.NaN;
  if (Number.isNaN(maxChunks)) return refuse('invalid-config', `--max-chunks must be a positive whole number (got ${JSON.stringify(maxText)})`, 2);
  // SEC MOD-7: a job the UI creates always carries a finite chunk bound.
  if (createdBy === 'ui' && maxChunks === null) return refuse('invalid-config', 'a job created from the UI (--source=ui) needs --max-chunks', 2);
  const setFlag = values.set as string | undefined;
  const fromSet = values['from-set'] as string | undefined;
  if (setFlag !== undefined && fromSet !== undefined) return refuse('invalid-config', '--set and --from-set cannot be combined', 2);
  // A UI caller names sets by id only: never a path, never viewports (the set names its own).
  if (createdBy === 'ui') {
    const given = UI_REFUSED_OPTIONS.filter((k) => values[k] !== undefined);
    if (given.length > 0) return refuse('invalid-config', `${given.map((k) => `--${k}`).join(', ')} is not taken from the UI: name a crawl set with --set or --from-set`, 2);
  }
  if (fromSet !== undefined) {
    const given = (['config', 'viewport', 'viewports'] as const).filter((k) => values[k] !== undefined);
    if (given.length > 0) return refuse('invalid-config', `--from-set and ${given.map((k) => `--${k}`).join(', ')} cannot be combined (the set names its config and viewports)`, 2);
  }
  // The set whose set.json supplies the config: --from-set always, --set for a UI caller.
  const namedSet = fromSet ?? (createdBy === 'ui' ? setFlag : undefined);
  let fromManifest: CrawlSetManifest | null = null;
  if (namedSet !== undefined) {
    const flag = fromSet !== undefined ? '--from-set' : '--set';
    if (!isSetId(namedSet)) return refuse('invalid-config', `${flag} ${JSON.stringify(String(namedSet).slice(0, 80))} is not a crawl set id`, 2);
    try {
      fromManifest = readCrawlSetManifest(runsRoot(), namedSet);
    } catch (e) {
      if (e instanceof ConfigError) return refuse('invalid-config', e.message, 2);
      throw e;
    }
    if (!fromManifest.configPath) return refuse('invalid-config', `crawl set ${namedSet} records no config`, 2);
  }
  // The crawl part, re-assembled and checked by the `ariadne crawl` validator (no --resume, --resume-set, --member).
  const crawlArgv: string[] = fromManifest === null ? [] : [`--config=${fromManifest.configPath}`];
  if (fromSet !== undefined && fromManifest !== null) crawlArgv.push(`--viewports=${viewportSpecsOf(fromManifest)}`);
  for (const name of Object.keys(CRAWL_OPTIONS) as CrawlOptionName[]) {
    const v = values[name];
    if (v === undefined || v === false) continue;
    // A boolean flag (--flows-first) is passed bare: parseArgs refuses `--flag=value` for it.
    if (v === true) crawlArgv.push(`--${name}`);
    else for (const one of Array.isArray(v) ? v : [v]) crawlArgv.push(`--${name}=${String(one)}`);
  }
  if (createdBy !== 'ui') return addChecked(crawlArgv, setFlag, createdBy, repeatFlag, maxChunks);
  const locked = await withAddLock(async () => uiQueueRefusal(setFlag ?? null) ?? addChecked(crawlArgv, setFlag, createdBy, repeatFlag, maxChunks));
  return locked ?? refuseRunning('queue-busy', 'queue busy, try again: another job was being added and held the add lock too long');
}

/** `queue add` after its own flags are checked: validates the crawl argv, resolves or creates the set, writes the job. */
async function addChecked(
  crawlArgv: string[], setFlag: string | undefined, createdBy: QueueJob['createdBy'], repeatFlag: string, maxChunks: number | null,
): Promise<QueueAddResult> {
  let createdSet: string | null = null;
  try {
    const args = parseCrawlArgv(crawlArgv, { queued: true });
    if (setFlag !== undefined && args.viewportsGiven) throw new CrawlUsageError('--set and --viewport(s) cannot be combined (the set decides its viewports)');
    const cfg = crawlConfigFor(args);
    let setId: string;
    if (setFlag !== undefined) {
      if (!isSetId(setFlag)) throw new ConfigError(`--set ${JSON.stringify(String(setFlag).slice(0, 80))} is not a crawl set id`);
      readCrawlSetManifest(runsRoot(cfg.outDir), setFlag); // exists and is a set (ConfigError otherwise)
      setId = setFlag;
    } else {
      setId = await initCrawlSet({
        config: cfg, viewports: args.viewports, mode: args.mode, flowsFirst: args.flowsFirst, resumeSetId: null, member: null,
        sessionLimitSec: args.sessionLimitSec, totals: args.totals, chunkMaxNewStates: args.chunkMaxNewStates,
        configPath: args.configPath, appVersion: args.appVersion, log: () => {},
      });
      createdSet = setDirFor(runsRoot(cfg.outDir), setId);
    }
    const fields = {
      kind: 'crawl-set-chunk' as const, target: cfg.target, setId, createdBy,
      args: canonicalCrawlArgv(args), repeat: { until: repeatFlag === 'once' ? 'once' as const : 'frontier-empty' as const, maxChunks },
    };
    // The worker's own check, now: the stored argv, the config and the set agree (SEC MOD-5).
    prepareCrawlSetChunk(fields);
    const { job } = addJob(fields);
    createdSet = null;
    return { exit: 0, env: { ok: true, jobId: job.id } };
  } catch (e) {
    // A set this call created for a job it could not write is removed again (it was never crawled).
    if (createdSet !== null) rmSync(createdSet, { recursive: true, force: true });
    if (e instanceof CrawlUsageError || e instanceof CrawlModeError || e instanceof ConfigError) return refuse('invalid-config', e.message, 2);
    const code = (e as { code?: unknown })?.code;
    if (typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS')) return refuse('invalid-config', (e as Error).message, 2);
    if (e instanceof SyntaxError) return refuse('invalid-config', `config is not JSON: ${e.message}`, 2);
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return refuse('not-found', (e as Error).message, 1);
    return refuse('internal', (e as Error).message, 1);
  }
}

async function addCommand(argv: string[], o: Out): Promise<number> {
  let r: QueueAddResult;
  try {
    r = await queueAdd(argv.filter((a) => a !== '--json'));
  } catch (e) {
    // Anything that escapes the add path (reading the queue, crash marking or the lock inside
    // add.lock) still answers one JSON envelope: a caller never sees an exit without one.
    return fail(o, 'internal', `queue add failed: ${(e as Error)?.message ?? String(e)}`, 1);
  }
  if (o.json) printEnvelope(r.env);
  else if (r.env.ok) console.log(r.env.jobId);
  else console.error(r.env.error!.message);
  return r.exit;
}

/** One `queue list` line. Crawl follow-ups (review F4): a queued job says what it waits for and since when. */
export function entryLine(e: QueueEntry): string {
  const s = e.status;
  const parts = [s.id, s.state, `cycle ${s.cycle}`, s.member ?? '-', e.job?.setId ?? '-'];
  if (e.job) parts.push(`repeat ${e.job.repeat.until}${e.job.repeat.maxChunks !== null ? ` max ${e.job.repeat.maxChunks}` : ''}`);
  // Review F1: the cycles that ran a chunk, when the job counts them and some cycles only waited.
  if (typeof s.chunksRun === 'number' && s.chunksRun !== s.cycle) parts.push(`chunks ${s.chunksRun}`);
  if (s.state === 'queued') {
    if (s.waitingFor) parts.push(waitingText(s.waitingFor));
    else if (s.backoff?.waitingFor) parts.push(s.backoff.waitingFor);
  }
  if (s.appVersion?.change) parts.push(`app version ${s.appVersion.change.member}: ${s.appVersion.change.from} -> ${s.appVersion.change.to}${s.appVersion.change.refused ? ' (refused)' : ''}`);
  if (s.error) parts.push(`${s.error.code}: ${s.error.message}`);
  if (e.problem) parts.push(`(${e.problem})`);
  return parts.join('  ');
}

/** `ariadne queue <verb> ...`: returns the exit code. */
export async function queueCommand(rest: string[]): Promise<number> {
  const [verb, ...argv] = rest;
  const o: Out = { json: argv.includes('--json') };
  if (verb === 'add') return addCommand(argv, o);
  if (verb === 'list') {
    try {
      parseArgs({ args: argv, options: { json: { type: 'boolean' } }, strict: true, allowPositionals: false });
    } catch (e) {
      return fail(o, 'invalid-config', (e as Error).message, 2);
    }
    const entries = listQueue();
    if (o.json) printEnvelope({ ok: true, data: entries.map((e) => ({ job: e.job, status: e.status })) });
    else for (const e of entries) console.log(entryLine(e));
    return 0;
  }
  if (verb === 'rm') {
    let positionals: string[];
    try {
      ({ positionals } = parseArgs({ args: argv, options: { json: { type: 'boolean' } }, strict: true, allowPositionals: true }));
    } catch (e) {
      return fail(o, 'invalid-config', (e as Error).message, 2);
    }
    if (positionals.length !== 1) return fail(o, 'invalid-config', `Usage:\n${QUEUE_USAGE}`, 2);
    try {
      const s = removeJob(positionals[0]);
      if (o.json) printEnvelope({ ok: true, jobId: s.id } satisfies CliEnvelope<never>);
      else console.log(`${s.id}: removed`);
      return 0;
    } catch (e) {
      if (e instanceof QueueError) return fail(o, e.code, e.message, 1);
      throw e;
    }
  }
  if (verb === 'run') {
    let values: { watch?: boolean; json?: boolean };
    try {
      ({ values } = parseArgs({ args: argv, options: { watch: { type: 'boolean' }, json: { type: 'boolean' } }, strict: true, allowPositionals: false }));
    } catch (e) {
      return fail(o, 'invalid-config', (e as Error).message, 2);
    }
    try {
      const r = await runWorker({ watch: values.watch === true, handleSignals: true, log: (m) => console.error(m) });
      if (r.lockHeld) return fail(o, 'lock-held', 'the crawl lock is held by another crawl; queued jobs stay queued', 1);
      if (o.json) printEnvelope({ ok: true, data: { cycles: r.cycles, stopped: r.stopped } });
      else console.error(`queue worker: ${r.cycles.length} cycle(s)${r.stopped ? ', stopped by a signal' : ''}`);
      return 0;
    } catch (e) {
      if (e instanceof LockError) return fail(o, 'lock-held', `Another queue worker is running: ${e.message}`, 1);
      throw e;
    }
  }
  console.error(`Usage:\n${QUEUE_USAGE}`);
  return 2;
}
