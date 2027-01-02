// The one `ariadne crawl` argv validator (crawl-run-queue, SEC MOD-5). `ariadne crawl` parses its
// arguments here, `ariadne queue add` validates the crawl part of its arguments here before it writes
// a QueueJob, and the run-queue worker re-parses QueueJob.args here before every cycle: a queued crawl
// is checked exactly like a manual one, at enqueue and again when it runs.
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildConfig, ConfigError, loadConfig, splitViewportList, validate, type CrawlConfig, type ViewportSpec } from '../config.ts';
import { checkModeOptions } from '../crawler.ts';
import { CrawlModeError, parsePriorityFlag } from '../crawl/frontier.ts';
import type { CrawlMode } from '../model.ts';

/** The `ariadne crawl` options (strict: any other option is a usage error). */
export const CRAWL_OPTIONS = {
  config: { type: 'string' },
  'measure-config': { type: 'string' },
  priorities: { type: 'string' },
  priority: { type: 'string', multiple: true },
  viewport: { type: 'string' },
  viewports: { type: 'string' },
  resume: { type: 'string' },
  'resume-set': { type: 'string' },
  member: { type: 'string' },
  'app-version': { type: 'string' },
  'max-states': { type: 'string' },
  'max-depth': { type: 'string' },
  'time-limit': { type: 'string' },
  'per-route-cap': { type: 'string' },
  'max-load': { type: 'string' },
  'session-limit': { type: 'string' },
  mode: { type: 'string' },
  'flows-first': { type: 'boolean' },
  'chunk-states': { type: 'string' },
  'total-states': { type: 'string' },
  'total-time': { type: 'string' },
} as const;

export type CrawlOptionName = keyof typeof CRAWL_OPTIONS;

/**
 * Options a queued crawl never carries: the queue names the set (QueueJob.setId) and the worker picks
 * the member each cycle.
 */
export const NOT_QUEUED: readonly CrawlOptionName[] = ['resume', 'resume-set', 'member'];

/** A usage error: the CLI prints it with the usage text and exits 2 ('invalid-config'). */
export class CrawlUsageError extends Error {
  constructor(message: string, readonly showUsage = true) {
    super(message);
  }
}

export interface CrawlArgs {
  /** The --config path as given, and absolute. */
  configPath: string;
  /** URL shortcut; configPath is empty until the CLI saves the generated config. */
  startUrl?: string;
  measureConfigPath: string | null;
  prioritiesPath: string | null;
  priority: string[];
  /** The viewport specs (default desktop; empty for --resume, which takes the checkpoint's). */
  viewports: ViewportSpec[];
  /** Whether --viewport or --viewports was given. */
  viewportsGiven: boolean;
  resume: string | null;
  resumeSet: string | null;
  member: string | null;
  appVersion: string | undefined;
  /** --max-load: replaces politeness.maxLoadAvg (0 skips the load guard). */
  maxLoad: number | null;
  budget: { maxStates?: number; maxDepth?: number; timeLimitSec?: number; perRouteCap?: number };
  mode: CrawlMode;
  /** --flows-first (crawl-mode-flows): valid only with --mode full. */
  flowsFirst: boolean;
  sessionLimitSec: number | null;
  chunkMaxNewStates: number | null;
  totals: { states: number | null; timeSec: number | null };
  /** The option values as parsed (for the queue's canonical argv). */
  values: Partial<Record<CrawlOptionName, string | string[] | boolean>>;
}

/**
 * Parses and checks `ariadne crawl` arguments: strict (an unknown option throws node's
 * ERR_PARSE_ARGS_* TypeError), --config or one URL required, D10 mode rules (CrawlModeError), and the exclusive
 * option pairs (CrawlUsageError). `o.queued` also refuses NOT_QUEUED options and positionals.
 * Nothing is read from disk here.
 */
export function parseCrawlArgv(argv: string[], o: { queued?: boolean } = {}): CrawlArgs {
  const { values, positionals } = parseArgs({ args: argv, options: CRAWL_OPTIONS, strict: true, allowPositionals: !o.queued });
  if (positionals.length > 1) throw new CrawlUsageError('crawl takes one URL');
  const startUrl = positionals[0];
  if (!values.config && !startUrl) throw new CrawlUsageError('--config is required', true);
  if (startUrl !== undefined) {
    if (['config', 'measure-config', 'priorities', 'resume', 'resume-set', 'member'].some((k) => values[k as CrawlOptionName] !== undefined)) {
      throw new CrawlUsageError('A URL cannot be combined with --config, --measure-config, --priorities or resume options; use a config file for these');
    }
    let url: URL;
    try { url = new URL(startUrl); } catch { throw new CrawlUsageError('crawl needs an absolute HTTP(S) URL'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new CrawlUsageError('crawl needs an HTTP(S) URL without embedded credentials');
    }
  }
  if (o.queued) {
    const given = NOT_QUEUED.filter((k) => values[k] !== undefined);
    if (given.length > 0) throw new CrawlUsageError(`${given.map((k) => `--${k}`).join(', ')} cannot be queued (the queue names the set; the worker picks the member)`);
  }
  // D10 modes: checked before the config is read, the lock is taken or anything is written (exit 2).
  const mode = (values.mode ?? 'bounded') as CrawlMode;
  const num = (v: string | undefined): number | null => (v === undefined ? null : v.trim() === '' ? Number.NaN : Number(v));
  const sessionLimitSec = num(values['session-limit']);
  const chunkMaxNewStates = num(values['chunk-states']);
  const totals = { states: num(values['total-states']), timeSec: num(values['total-time']) };
  const flowsFirst = values['flows-first'] === true;
  if (mode !== 'bounded' && mode !== 'full' && mode !== 'flows') throw new CrawlModeError(`--mode must be bounded, full or flows (got ${JSON.stringify(values.mode)})`);
  if (mode === 'full') {
    const ignored = (['max-states', 'max-depth', 'time-limit'] as const).filter((k) => values[k] !== undefined);
    if (ignored.length > 0) throw new CrawlModeError(`${ignored.map((k) => `--${k}`).join(', ')} do not apply in --mode full (use --total-states / --total-time; maxDepth is a priority penalty there)`);
  }
  checkModeOptions(mode, { sessionLimitSec, chunkMaxNewStates, totals, flowsFirst });
  const exclusive: [string, unknown][][] = [
    [['--viewport', values.viewport], ['--viewports', values.viewports]],
    [['--resume', values.resume], ['--resume-set', values['resume-set']]],
    [['--resume', values.resume], ['--viewports', values.viewports]],
    [['--resume-set', values['resume-set']], ['--viewports', values.viewports]],
    [['--resume-set', values['resume-set']], ['--viewport', values.viewport]],
  ];
  for (const [[a, va], [b, vb]] of exclusive) {
    if (va !== undefined && vb !== undefined) throw new CrawlUsageError(`${a} and ${b} cannot be combined`);
  }
  // A comma-separated list; a bare `touch` folds into the WxH before it. --viewport is a one-item alias.
  // --resume continues one snapshot at its own viewport: no default here, and a --viewport must match it.
  const viewports = values.viewports !== undefined ? splitViewportList(values.viewports)
    : values.viewport !== undefined ? splitViewportList(values.viewport)
      : values.resume !== undefined ? [] : splitViewportList('desktop');
  if (values.viewport !== undefined && viewports.length !== 1) throw new ConfigError('--viewport takes one viewport; use --viewports for a list');
  const budget: CrawlArgs['budget'] = {};
  if (values['max-states']) budget.maxStates = Number(values['max-states']);
  if (values['max-depth']) budget.maxDepth = Number(values['max-depth']);
  if (values['time-limit']) budget.timeLimitSec = Number(values['time-limit']);
  if (values['per-route-cap']) budget.perRouteCap = Number(values['per-route-cap']);
  return {
    configPath: values.config ? resolve(values.config) : '',
    startUrl,
    measureConfigPath: values['measure-config'] ?? null,
    prioritiesPath: values.priorities ?? null,
    priority: values.priority ?? [],
    viewports,
    viewportsGiven: values.viewport !== undefined || values.viewports !== undefined,
    resume: values.resume ?? null,
    resumeSet: values['resume-set'] ?? null,
    member: values.member ?? null,
    appVersion: values['app-version'],
    maxLoad: values['max-load'] !== undefined ? Number(values['max-load'] || NaN) : null,
    budget,
    mode,
    flowsFirst,
    sessionLimitSec,
    chunkMaxNewStates,
    totals,
    values: values as CrawlArgs['values'],
  };
}

/**
 * The crawl config the parsed arguments describe: the --config file with its measure config and
 * priorities, then each --priority rule, then the budget and --max-load overrides, validated (ConfigError).
 */
export function crawlConfigFor(a: CrawlArgs): CrawlConfig {
  const cfg = a.startUrl === undefined
    ? loadConfig(a.configPath, { measureConfigPath: a.measureConfigPath, prioritiesPath: a.prioritiesPath })
    : buildConfig({
      target: new URL(a.startUrl).hostname.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || 'app',
      startUrl: a.startUrl,
      role: { name: 'signed-out' },
    });
  // --priority rules come after the file's (D10); each is a plain pattern (never `{ re }`) and a finite weight.
  cfg.priorityRules = [...cfg.priorityRules, ...a.priority.map(parsePriorityFlag)];
  Object.assign(cfg.budget, a.budget);
  if (a.maxLoad !== null) cfg.politeness.maxLoadAvg = a.maxLoad;
  return validate(cfg);
}

/**
 * The canonical argv of a queued crawl: every given option as one `--name=value` token (a boolean
 * flag, --flows-first, as a bare `--name`), in CRAWL_OPTIONS order, with --config, --measure-config and --priorities made absolute (the worker may
 * run from another directory). parseCrawlArgv(canonicalCrawlArgv(a)) describes the same crawl.
 */
export function canonicalCrawlArgv(a: CrawlArgs): string[] {
  const out: string[] = [];
  const abs = (p: string): string => (isAbsolute(p) ? p : resolve(p));
  for (const name of Object.keys(CRAWL_OPTIONS) as CrawlOptionName[]) {
    const v = a.values[name];
    if (v === undefined || v === false) continue;
    if (v === true) {
      out.push(`--${name}`);
      continue;
    }
    for (const one of Array.isArray(v) ? v : [v]) {
      const value = name === 'config' || name === 'measure-config' || name === 'priorities' ? abs(one) : one;
      out.push(`--${name}=${value}`);
    }
  }
  return out;
}
