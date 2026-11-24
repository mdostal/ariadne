// `ariadne queue add|list|rm|run [--watch]` (crawl-run-queue, C9, C11). The queue itself is
// src/crawl/queue.ts. Every subcommand takes --json (one CliEnvelope on stdout).
//
// `queue add` validates the crawl part of its arguments with the one `ariadne crawl` validator
// (src/cli/crawl-args.ts), resolves the crawl set (--set <setId>, else a new 'pending' set from
// initCrawlSet), and writes the immutable QueueJob and its 'queued' JobStatus. Its parser is strict:
// an unknown option exits 2. SEC MOD-7: --source=ui (or ARIADNE_CALLER=ui) needs --max-chunks.
import { parseArgs } from 'node:util';
import { ConfigError } from '../config.ts';
import { rmSync } from 'node:fs';
import { initCrawlSet, isSetId, readCrawlSetManifest, setDirFor } from '../crawl/crawl-set.ts';
import { CrawlModeError } from '../crawl/frontier.ts';
import {
  addJob, listQueue, prepareCrawlSetChunk, QueueError, removeJob, runWorker, type QueueEntry, type QueueJob,
} from '../crawl/queue.ts';
import { LockError } from '../lock.ts';
import { runsRoot } from '../paths.ts';
import { canonicalCrawlArgv, CRAWL_OPTIONS, crawlConfigFor, CrawlUsageError, parseCrawlArgv, type CrawlOptionName } from './crawl-args.ts';
import { CliError, printEnvelope, type CliEnvelope } from './json.ts';

export const QUEUE_USAGE = `  ariadne queue add --config <file> [crawl options] [--set <setId>] [--repeat until-empty|once] [--max-chunks N]
                    [--source cli|ui] [--json]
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
} as const;

interface Out {
  json: boolean;
}

function fail(o: Out, code: CliError['code'], message: string, exit: number, jobId?: string): number {
  if (o.json) printEnvelope<never>({ ok: false, error: { code, message }, ...(jobId ? { jobId } : {}) });
  else console.error(message);
  return exit;
}

/** What `queue add` answers: its exit code and its envelope (printed as JSON with --json). */
export interface QueueAddResult { exit: number; env: CliEnvelope<never> }

function refuse(code: CliError['code'], message: string, exit: number): QueueAddResult {
  return { exit, env: { ok: false, error: { code, message } } };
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
  // The crawl part, re-assembled and checked by the `ariadne crawl` validator (no --resume, --resume-set, --member).
  const crawlArgv: string[] = [];
  for (const name of Object.keys(CRAWL_OPTIONS) as CrawlOptionName[]) {
    const v = values[name];
    if (v === undefined || v === false) continue;
    // A boolean flag (--flows-first) is passed bare: parseArgs refuses `--flag=value` for it.
    if (v === true) crawlArgv.push(`--${name}`);
    else for (const one of Array.isArray(v) ? v : [v]) crawlArgv.push(`--${name}=${String(one)}`);
  }
  const setFlag = values.set as string | undefined;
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
  const r = await queueAdd(argv.filter((a) => a !== '--json'));
  if (o.json) printEnvelope(r.env);
  else if (r.env.ok) console.log(r.env.jobId);
  else console.error(r.env.error!.message);
  return r.exit;
}

function entryLine(e: QueueEntry): string {
  const s = e.status;
  const parts = [s.id, s.state, `cycle ${s.cycle}`, s.member ?? '-', e.job?.setId ?? '-'];
  if (e.job) parts.push(`repeat ${e.job.repeat.until}${e.job.repeat.maxChunks !== null ? ` max ${e.job.repeat.maxChunks}` : ''}`);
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
