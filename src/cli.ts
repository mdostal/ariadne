#!/usr/bin/env node
// ariadne crawl --config <file> [--viewports <spec,...> | --viewport <spec>] [--measure-config <file>] [--priorities <file>] [--priority <pattern=weight> ...] [--resume-set <setId>] [--member <name>] ...
// ariadne summarize <graph.json> [--out <file.md>] [--top N]
// ariadne measure <run-dir> [--show] [--json] [--top N] | ariadne measure <set-dir|set-id> [--json]
// ariadne measure [--json] --background [--] <run-dir|set-dir|set-id> | ariadne measure --job=<job id> [--] <same>
// ariadne features <run-dir|set-id> [--json]
// ariadne breakpoints <url> [--config <file>] [--json]
// ariadne jobs list [--active] [--json] | ariadne jobs cancel [--json] [--] <id>
// ariadne queue add|list|rm|run [--watch] ... [--json]
// ariadne priorities list|set|rm --target=<t> ... (the uncommitted overlay, src/cli/priorities.ts)
// ariadne flows list|accept|reject|rename|export ... (suggestions into the overlay, src/cli/flows.ts)
// ariadne digest --config <file> <runDir|graph.json> [--out measures.json] [--md <file>] [--top N] (src/cli/digest.ts)
// ariadne diff --config <file> <old> <new> | --previous <new>... [--md <file>] [--fail-on-notable] (src/cli/diff.ts)
// ariadne contrast --config <file> <runDir|graph.json> [--out contrast.json] [--max-states N] [--session-limit SEC] (src/cli/contrast.ts)
// ariadne chart <runDir|graph.json>... --out <dir> [--config <target config>] [--title T] [--no-layout] (src/cli/chart.ts)
// ariadne guide route|serve|mcp --config <file> <runDir|graph.json>... (docs/guide.md, src/cli/guide.ts)
// ariadne check <run-dir|set-dir|set-id> (findings.json from stored data: docs/quality.md, src/quality/cli.ts)
// ariadne auth --config <file> [--if-stale] (src/cli/auth.ts, docs/auth.md)
// ariadne pin record|show ... (src/cli/pin.ts, docs/pinned-crawls.md)
// ariadne review --config <file> --repo <name> (src/cli/review.ts)
// ariadne ui [--port N]
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ConfigError } from './config.ts';
import { resumeDirFor } from './crawler.ts';
import { runCrawlSet } from './crawl/crawl-set.ts';
import { CrawlModeError } from './crawl/frontier.ts';
import { LockError } from './lock.ts';
import { crawlConfigFor, CrawlUsageError, parseCrawlArgv, type CrawlArgs } from './cli/crawl-args.ts';
import { queueCommand, QUEUE_USAGE } from './cli/queue.ts';
import { CliError, printEnvelope, type CliEnvelope } from './cli/json.ts';
import { uiServerEnv } from './cli/ui-env.ts';
import { featuresCommand, FEATURES_USAGE } from './cli/features.ts';
import { breakpointsCommand, BREAKPOINTS_USAGE } from './cli/breakpoints.ts';
import { prioritiesCommand, PRIORITIES_USAGE } from './cli/priorities.ts';
import { flowsCommand, FLOWS_USAGE } from './cli/flows.ts';
import { digestCommand, DIGEST_USAGE } from './cli/digest.ts';
import { diffCommand, DIFF_USAGE } from './cli/diff.ts';
import { contrastCommand, CONTRAST_USAGE } from './cli/contrast.ts';
import { chartCommand, CHART_USAGE } from './cli/chart.ts';
import { guideCommand, GUIDE_USAGE } from './cli/guide.ts';
import { CHECK_USAGE } from './quality/usage.ts';
import { JUDGE_USAGE } from './judge/usage.ts';
import { MOTION_USAGE } from './motion/usage.ts';
import { authCommand, AUTH_USAGE } from './cli/auth.ts';
import { FORECAST_USAGE, forecastCommand } from './cli/forecast.ts';
import { PARITY_USAGE, parityCommand } from './cli/parity.ts';
import { pinCommand, PIN_USAGE } from './cli/pin.ts';
import { probeCommand, PROBE_USAGE } from './cli/probe.ts';
import { REVIEW_USAGE, reviewCommand } from './cli/review.ts';
import { runMeasureJob, startMeasureJob } from './cli/measure-job.ts';
import { crawlSetRefFor, measureConfigChanged, measureRun, measureSet, type CrawlSetRef, type MeasureOptions } from './measure/index.ts';
import { requiresRemeasure, type SetScoresFile } from './measure/scores.ts';
import { overlayFlowsIn, rankStates, readScoresFileAtPath, scoresStalenessAtPath, UnsupportedScoresError, type RankedState } from './read/scores.ts';
import { NotFoundError } from './read/validate.ts';
import { ensureChromium } from './cli/browser-install.ts';
import { ariadneHome, ensurePrivateDir, writePrivateAtomic } from './paths.ts';
import { readGraphJson } from './store.ts';
import { summaryMarkdown } from './summary.ts';
import { graphPaths } from './cli/run-paths.ts';
import { readJudgeBeside, readMeasuresBeside } from './judge/read.ts';
import { cancelJob, markCrashedIfStale, type JobStatus } from './jobs.ts';
import { createReadApi, isJobId } from './read/index.ts';

const USAGE = `Usage:
  ariadne crawl <url> (signed out, safe defaults; writes a chart after crawling)
  ariadne crawl --config <file> [--viewports <spec,...> | --viewport <spec>] [--app-version <v>]
                [--measure-config <file>] [--priorities <file>] [--priority <pattern=weight> ...]
                [--resume-set <setId> | --resume <runDir>] [--member <viewport>]
                [--max-states N] [--max-depth N] [--time-limit SEC] [--per-route-cap N] [--session-limit SEC]
                [--max-load N]   (waits while the 1-minute load average is above N; 0: never waits)
                [--mode bounded|full|flows] [--flows-first] [--chunk-states N] [--total-states N] [--total-time SEC]
                mode: bounded (default) caps the crawl by maxStates, maxDepth and timeLimitSec; full ignores them,
                      needs --session-limit (one chunk per invocation) and runs until the frontier is empty
                      or a --total-states / --total-time / budget.hardMaxStates cap is reached; flows walks
                      towards each declared flow of the measure config (maxStates and timeLimitSec cap it,
                      maxDepth is only a penalty) and writes walkthroughs.json; --flows-first (with --mode full)
                      walks the flows first, then maps everything
                spec: desktop | tablet | mobile | phone | <config name> | WxH | WxH,touch | auto (default: desktop)
                measure config: --measure-config, else <config dir>/<target>.measure.json if present
                priorities: --priorities, else <config dir>/<target>.priorities.json if present, then each --priority
  ariadne summarize <graph.json> [--out <file.md>] [--top N]
  ariadne measure <run-dir> [--measure-config <file>] [--show] [--json] [--top N]   (--show: stale when the measure config changed)
  ariadne measure <set-dir|set-id> [--measure-config <file>] [--json]   (every crawled member, then runs/sets/<set-id>/scores-set.json)
                measure config: --measure-config, else <crawl config dir>/<target>.measure.json of the snapshot's crawl set,
                else configs/<target>.measure.json of this checkout, else none (built-in presets, auto flows only)
  ariadne measure [--measure-config <file>] [--json] --background [--] <run-dir|set-dir|set-id>
                (registers a measure job in ARIADNE_HOME/jobs, prints its id at once; poll with \`ariadne jobs list\`)
${FEATURES_USAGE}
${BREAKPOINTS_USAGE}
${PRIORITIES_USAGE}
${FLOWS_USAGE}
${DIGEST_USAGE}
${DIFF_USAGE}
${PARITY_USAGE}
${FORECAST_USAGE}
${CONTRAST_USAGE}
${CHART_USAGE}
${GUIDE_USAGE}
${CHECK_USAGE}
${JUDGE_USAGE}
${MOTION_USAGE}
${AUTH_USAGE}
${PIN_USAGE}
${PROBE_USAGE}
${REVIEW_USAGE}
  ariadne jobs list [--active] [--json]   (marks crashed jobs failed)
  ariadne jobs cancel [--json] [--] <job id>
${QUEUE_USAGE}
  ariadne ui [--port N]          (127.0.0.1 only; build first: scripts/env.sh npm --prefix ui run build)`;

/** Where `measure` looks for the measure config: MeasureOptions.measureConfigPath and configsDir. */
type MeasureWhere = Pick<MeasureOptions, 'measureConfigPath' | 'configsDir'>;

interface MeasureData {
  snapshotId: string;
  ranking: RankedState[];
}

function rankingText(runDir: string, snapshotId: string, ranking: RankedState[], total: number): string {
  const lines = [`${snapshotId}: ${total} states, scores in ${runDir}/scores.json`, `Ranked by items.controls (page), top ${ranking.length} of ${total}:`];
  lines.push(`${'#'.padStart(4)}  ${'page'.padStart(5)}  ${'fold'.padStart(5)}  route  title  state`);
  ranking.forEach((r, i) => {
    const n = (v: number | null): string => (v === null ? '-' : String(v)).padStart(5);
    lines.push(`${String(i + 1).padStart(4)}  ${n(r.page)}  ${n(r.fold)}  ${r.route}  ${JSON.stringify(r.title)}  ${r.stateId}`);
  });
  return `${lines.join('\n')}\n`;
}

/**
 * `measure <run-dir>` re-measures and overwrites scores.json and scores.sqlite; `--show` prints the
 * ranking from the existing scores.json and refuses it ('stale-graph') when a re-measure is
 * required. Either way the ranking is read back through src/read. A directory holding set.json, or a
 * set id resolved under the runs root, is a crawl set instead (measureSetCommand). Never takes the
 * crawl lock.
 */
function measureCommand(rest: string[]): number {
  const json = rest.includes('--json');
  const fail = (code: CliError['code'], message: string, exit = 1): number => {
    if (json) printEnvelope<MeasureData>({ ok: false, error: { code, message } });
    else console.error(message);
    return exit;
  };
  let values: { show?: boolean; json?: boolean; top?: string; 'measure-config'?: string; background?: boolean; job?: string };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        show: { type: 'boolean' }, json: { type: 'boolean' }, top: { type: 'string', default: '20' }, 'measure-config': { type: 'string' },
        background: { type: 'boolean' }, job: { type: 'string' },
      },
    }));
  } catch (e) {
    return fail('invalid-config', `${(e as Error).message}\n${USAGE}`, 2);
  }
  // The repo's configs directory, not the working directory's: the UI spawns this CLI from its own
  // build directory, and both must find the same file.
  const where: MeasureWhere = { measureConfigPath: values['measure-config'], configsDir: resolve(REPO_ROOT, 'configs') };
  if (values.background || values.job !== undefined) return measureJobCommand(values, positionals, json, fail, where);
  const top = Number(values.top);
  if (positionals.length !== 1 || !Number.isInteger(top) || top < 1) return fail('invalid-config', USAGE, 2);
  const runDir = positionals[0];
  try {
    const set = crawlSetRefFor(runDir);
    if (set !== null) {
      if (values.show) return fail('invalid-config', `--show takes a run directory, not a crawl set\n${USAGE}`, 2);
      return measureSetCommand(set, json, where);
    }
    if (!values.show) measureRun(runDir, { log: (line) => console.error(line), ...where });
    const scores = readScoresFileAtPath(runDir);
    if (scores === null) throw new CliError('not-found', `No scores.json in ${runDir}; run \`ariadne measure ${runDir}\` first`);
    let stale = scoresStalenessAtPath(runDir, scores, overlayFlowsIn(ariadneHome()));
    // The read library never re-reads the measure config file; --show does, so an edited, added or
    // removed file is reported before any value is printed.
    if (values.show && stale !== 'graph-changed' && measureConfigChanged(runDir, scores, where)) stale = 'measure-config-changed';
    if (requiresRemeasure(stale)) {
      throw new CliError('stale-graph', `scores.json in ${runDir} is stale (${stale}); re-measure with \`ariadne measure ${runDir}\``);
    }
    if (stale) console.error(`warning: scores.json in ${runDir} is ${stale}: its values are valid, newer leaves are not measured; re-measure to add them`);
    const all = rankStates(scores);
    const ranking = all.slice(0, top);
    if (json) printEnvelope<MeasureData>({ ok: true, data: { snapshotId: scores.snapshotId, ranking } } satisfies CliEnvelope<MeasureData>);
    else process.stdout.write(rankingText(runDir, scores.snapshotId, ranking, all.length));
    return 0;
  } catch (e) {
    if (e instanceof CliError) return fail(e.code, e.message);
    if (e instanceof NotFoundError) return fail('not-found', e.message);
    if (e instanceof UnsupportedScoresError) return fail('stale-graph', e.message);
    if (e instanceof ConfigError) return fail('invalid-config', e.message);
    return fail('internal', e instanceof Error ? e.message : String(e));
  }
}

/**
 * `measure --background` (register a measure job, start its detached worker, print {ok, jobId}) and
 * `measure --job=<id>` (the worker itself), src/cli/measure-job.ts. Neither takes the crawl lock.
 */
function measureJobCommand(
  values: { show?: boolean; background?: boolean; job?: string },
  positionals: string[],
  json: boolean,
  fail: (code: CliError['code'], message: string, exit?: number) => number,
  where: MeasureWhere,
): number {
  if (values.show || (values.background && values.job !== undefined) || positionals.length !== 1) {
    return fail('invalid-config', `--background and --job take one run directory or crawl set and no --show\n${USAGE}`, 2);
  }
  const caller = process.env.ARIADNE_CALLER;
  // The UI never names a file: a measure config path from it is refused (the CLI is the trust boundary).
  if (caller === 'ui' && where.measureConfigPath != null) {
    return fail('invalid-config', `--measure-config is not taken from the UI\n${USAGE}`, 2);
  }
  try {
    if (values.job !== undefined) return runMeasureJob(values.job, positionals[0], { caller, where });
    const r = startMeasureJob(positionals[0], { caller, cliEntry: CLI_ENTRY, measureConfigPath: where.measureConfigPath ?? undefined });
    if (json) printEnvelope(r.env);
    else if (r.env.ok) console.log(r.env.jobId);
    else console.error(`${r.env.error?.message ?? 'measure job refused'}${r.env.jobId ? ` (job ${r.env.jobId})` : ''}`);
    return r.exit;
  } catch (e) {
    if (e instanceof CliError) return fail(e.code, e.message);
    if (e instanceof ConfigError) return fail('invalid-config', e.message);
    return fail('internal', e instanceof Error ? e.message : String(e));
  }
}

/** The `measure <set-dir|set-id> --json` data: the set id, the measured members (as in scores-set.json) and the skipped ones. */
interface MeasureSetData {
  setId: string;
  members: SetScoresFile['members'];
  skipped: { viewportName: string; reason: string }[];
}

/**
 * `measure <set-dir|set-id>`: measures every crawled member and writes scores-set.json. Skipped
 * members are logged to stderr (`skipped <viewportName>: <why>`) and do not fail the command. Errors
 * propagate to measureCommand, which maps them to codes. Never takes the crawl lock.
 */
function measureSetCommand(set: CrawlSetRef, json: boolean, where: MeasureWhere): number {
  const r = measureSet(set, { log: (line) => console.error(line), ...where });
  const data: MeasureSetData = { setId: r.file.setId, members: r.file.members, skipped: r.skipped };
  if (json) printEnvelope<MeasureSetData>({ ok: true, data } satisfies CliEnvelope<MeasureSetData>);
  else {
    for (const run of r.runs) {
      console.log(`${run.scores.snapshotId} (${run.scores.viewportClass}): ${Object.keys(run.scores.states).length} states, scores in ${run.scoresPath}`);
    }
    console.log(`set ${r.file.setId}: ${r.file.members.length} of ${r.file.members.length + r.skipped.length} members measured, ${r.path}`);
  }
  return 0;
}

/** The repository root (this file is src/cli.ts). */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The CLI entry `ariadne ui` hands to the UI as ARIADNE_BIN. */
const CLI_ENTRY = resolve(REPO_ROOT, 'bin', 'ariadne.js');
/** Next's standalone server; with outputFileTracingRoot at the repo root it sits under ui/. */
const UI_SERVER = resolve(REPO_ROOT, 'ui', '.next', 'standalone', 'ui', 'server.js');
const UI_DEFAULT_PORT = 3200;

/** One `jobs list` line: id, kind, state, then the cycle, member and app version of a queued crawl. */
function jobLine(j: JobStatus): string {
  const parts = [j.id, j.kind, `${j.state}${j.cancelRequested ? ' (cancel requested)' : ''}`];
  if (j.kind === 'crawl-set-chunk') parts.push(`cycle ${j.cycle}`, j.member ?? '-');
  const av = j.appVersion;
  if (av && j.member && Object.hasOwn(av.members, j.member)) parts.push(`app ${av.members[j.member] ?? 'unknown'}`);
  if (av?.change) parts.push(`app version changed (${av.change.member}: ${av.change.from} -> ${av.change.to}${av.change.refused ? ', refused' : ''})`);
  if (j.error) parts.push(j.error.code === 'internal' || j.error.code === 'crashed' ? `${j.error.code}: ${j.error.message}` : j.error.code);
  return parts.join('  ');
}

/** `ariadne jobs list|cancel` (ui-scaffold-guards; crawl-run-queue adds the 10-minute rule and the queue fields). */
function jobsCommand(rest: string[]): number {
  const [verb, ...args] = rest;
  if (verb === 'list') {
    const { values } = parseArgs({ args, options: { active: { type: 'boolean' }, json: { type: 'boolean' } } });
    // The next reader that writes marks ghosts (dead pid and a heartbeat older than 120 s, or any pid and
    // a heartbeat older than 10 minutes: SEC MIN-2), so the UI never polls one forever.
    const jobs = createReadApi().listJobs().map((j) => markCrashedIfStale(j))
      .filter((j) => !values.active || j.state === 'queued' || j.state === 'running');
    if (values.json) printEnvelope({ ok: true, data: jobs } satisfies CliEnvelope<JobStatus[]>);
    else for (const j of jobs) console.log(jobLine(j));
    return 0;
  }
  if (verb === 'cancel') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { json: { type: 'boolean' } } });
    if (positionals.length !== 1) {
      console.error(USAGE);
      return 2;
    }
    const id = positionals[0];
    const job = isJobId(id) ? createReadApi().loadJob(id) : null;
    if (!job) {
      const env: CliEnvelope<never> = { ok: false, error: { code: 'not-found', message: `No job ${JSON.stringify(id.slice(0, 80))}` } };
      if (values.json) printEnvelope(env);
      else console.error(env.error!.message);
      return 1;
    }
    const next = cancelJob(job);
    if (values.json) printEnvelope({ ok: true, data: next, jobId: next.id } satisfies CliEnvelope<JobStatus>);
    else console.log(`${next.id}: ${next.state}${next.cancelRequested ? ' (cancel requested)' : ''}`);
    return 0;
  }
  console.error(USAGE);
  return 2;
}

/**
 * `ariadne ui`: the standalone UI server on 127.0.0.1 only (SEC MAJ-2). There is no host option
 * (--host and --hostname are unknown options), HOST, HOSTNAME and ARIADNE_UI_HOST from this
 * process's environment are ignored, and the child gets HOSTNAME=127.0.0.1 explicitly, because
 * Next's standalone server binds every interface when HOSTNAME is unset. The child also gets the
 * roots, ARIADNE_CURVES_REPO included (src/cli/ui-env.ts).
 */
async function uiCommand(rest: string[]): Promise<number> {
  const { values } = parseArgs({ args: rest, options: { port: { type: 'string' } } });
  const port = values.port === undefined ? UI_DEFAULT_PORT : Number(values.port);
  if (!/^\d{1,5}$/.test(values.port ?? '0') || !Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`--port must be a port number (1-65535), got ${JSON.stringify(values.port)}`);
    return 2;
  }
  if (!existsSync(UI_SERVER)) {
    console.error(`The UI is not built. Build it first: scripts/env.sh npm --prefix ui run build`);
    return 1;
  }
  const env = uiServerEnv(process.env, { port, repoRoot: REPO_ROOT, cliEntry: CLI_ENTRY });
  console.error(`ariadne ui: http://127.0.0.1:${port} (loopback only)`);
  const child = spawn(process.execPath, [UI_SERVER], { env, stdio: 'inherit', shell: false });
  const forward = (sig: NodeJS.Signals) => () => child.kill(sig);
  process.on('SIGINT', forward('SIGINT'));
  process.on('SIGTERM', forward('SIGTERM'));
  return new Promise((done) => {
    child.on('error', (e) => {
      console.error(`ariadne ui: cannot start the UI server: ${e.message}`);
      done(1);
    });
    child.on('exit', (code, signal) => done(code ?? (signal ? 0 : 1)));
  });
}

/**
 * `crawl`: every crawl is a crawl set (D9), run by runCrawlSet, which takes the crawl lock once for
 * the whole set. The CLI never takes the lock itself. Config, viewport and --resume errors stop it
 * before the lock, a browser or any write.
 */
async function crawlCommand(rest: string[]): Promise<number> {
  // The one crawl argv validator (src/cli/crawl-args.ts), shared with `queue add` and the run-queue
  // worker. Usage and D10 mode errors stop it before the config is read, the lock or any write (exit 2).
  let args: CrawlArgs;
  try {
    args = parseCrawlArgv(rest);
  } catch (e) {
    if (!(e instanceof CrawlModeError || e instanceof CrawlUsageError)) throw e;
    console.error(`${e instanceof CrawlUsageError && e.message === '--config is required' ? '' : `${e.message}\n`}${USAGE}`);
    return 2;
  }
  const cfg = crawlConfigFor(args);
  if (args.startUrl !== undefined) {
    // Keep the config for later resume/digest commands. Private because a URL can contain tokens.
    const dir = mkdtempSync(join(ensurePrivateDir(join(ariadneHome(), 'configs')), 'crawl-'));
    args.configPath = join(dir, 'crawl.json');
    writePrivateAtomic(args.configPath, JSON.stringify(cfg, null, 2));
    console.log(`config: ${args.configPath}`);
    await ensureChromium();
  }
  const runDirs: string[] = [];
  const { viewports, mode, sessionLimitSec, chunkMaxNewStates, totals } = args;
  // Checked before the lock is taken: a resume directory outside the runs root is refused.
  const resumeDir = args.resume !== null ? resumeDirFor(cfg, args.resume) : undefined;
  let refused: string | null = null;
  let manifest: Awaited<ReturnType<typeof runCrawlSet>>;
  try {
    manifest = await runCrawlSet({
      config: cfg, viewports, mode, flowsFirst: args.flowsFirst,
      resumeSetId: args.resumeSet, member: args.member,
      sessionLimitSec, totals, chunkMaxNewStates,
      configPath: args.configPath, appVersion: args.appVersion, resumeDir,
      onMemberDone: (_m, { graph, runDir }) => {
        if (graph.states.length > 0) runDirs.push(runDir);
        console.log(`graph: ${runDir}/graph.json, ${runDir}/graph.sqlite (${graph.snapshot.status})`);
        // robots.txt or safety refused the start URL (D11): nothing was crawled, and that is a failure.
        if (graph.states.length === 0 && /^(robots|blocked):/.test(graph.snapshot.stopReason ?? '')) refused ??= graph.snapshot.stopReason;
        // t-044: the app version changed under queue.appVersionChange "refuse": the member was refused.
        if (graph.snapshot.status === 'interrupted' && /^app version changed /.test(graph.snapshot.stopReason ?? '')) refused ??= graph.snapshot.stopReason;
        // D16: a signed-in crawl that found itself signed out, in the wrong org, or on another Clerk key stopped there.
        if (graph.snapshot.status === 'interrupted' && /^(signed out|org guard|blocked|robots unavailable):/.test(graph.snapshot.stopReason ?? '')) refused ??= graph.snapshot.stopReason;
      },
    });
  } catch (e) {
    // Another crawl (or a run-queue worker cycle) holds the lock: nothing was written (code 'lock-held').
    if (e instanceof LockError) {
      console.error(`lock-held: ${e.message}`);
      return 1;
    }
    // A checkpoint or crawl set in another mode is refused before the lock (exit 2, 'invalid-config').
    if (!(e instanceof CrawlModeError)) throw e;
    console.error(e.message);
    return 2;
  }
  console.log(`set: ${manifest.id} (${manifest.status})`);
  if (refused !== null) {
    console.error(refused);
    return 1;
  }
  if (args.startUrl !== undefined) {
    if (runDirs.length === 0) throw new Error('No screens were captured; no chart was written');
    const chartDir = join(dirname(args.configPath), 'chart');
    return chartCommand([...runDirs, '--out', chartDir, '--config', args.configPath]);
  }
  return 0;
}

/**
 * The usage lines of one command: each block that starts `  ariadne <cmd>` and the indented lines under
 * it, up to the next `  ariadne ` line. The whole USAGE when `cmd` names no command.
 */
function usageFor(cmd: string | undefined): string {
  const lines = USAGE.split('\n');
  const out: string[] = [];
  let inBlock = false;
  for (const line of lines.slice(1)) {
    if (line.startsWith('  ariadne ')) inBlock = cmd !== undefined && (line === `  ariadne ${cmd}` || line.startsWith(`  ariadne ${cmd} `));
    if (inBlock) out.push(line);
  }
  return out.length > 0 ? `Usage:\n${out.join('\n')}` : USAGE;
}

/** `help`, `--help` or `-h` before any `--`: print the usage (of the command, when one is named) and succeed. */
function helpRequest(argv: string[]): { cmd: string | undefined } | null {
  const end = argv.indexOf('--');
  const head = end < 0 ? argv : argv.slice(0, end);
  if (head[0] === 'help') return { cmd: head[1] };
  if (head.includes('--help') || head.includes('-h')) return { cmd: head[0]?.startsWith('-') ? undefined : head[0] };
  return null;
}

async function main(argv: string[]): Promise<number> {
  const help = helpRequest(argv);
  if (help) {
    console.log(usageFor(help.cmd));
    return 0;
  }
  const [cmd, ...rest] = argv;
  if (cmd === 'crawl') return crawlCommand(rest);
  if (cmd === 'summarize') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { out: { type: 'string' }, top: { type: 'string', default: '20' } },
    });
    if (!positionals[0]) {
      console.error(USAGE);
      return 2;
    }
    const [graphFile, runDir] = graphPaths(positionals[0]);
    const md = summaryMarkdown(readGraphJson(graphFile), Number(values.top), readJudgeBeside(runDir), readMeasuresBeside(runDir));
    if (values.out) {
      mkdirSync(dirname(values.out), { recursive: true });
      writeFileSync(values.out, md);
    } else process.stdout.write(md);
    return 0;
  }
  if (cmd === 'measure') return measureCommand(rest);
  if (cmd === 'features') return featuresCommand(rest);
  if (cmd === 'breakpoints') return breakpointsCommand(rest);
  if (cmd === 'jobs') return jobsCommand(rest);
  if (cmd === 'queue') return queueCommand(rest);
  if (cmd === 'priorities') return prioritiesCommand(rest);
  if (cmd === 'flows') return flowsCommand(rest, { configsDir: resolve(REPO_ROOT, 'configs') });
  if (cmd === 'digest') return digestCommand(rest);
  if (cmd === 'diff') return diffCommand(rest);
  if (cmd === 'parity') return parityCommand(rest);
  if (cmd === 'forecast') return forecastCommand(rest);
  if (cmd === 'contrast') return contrastCommand(rest);
  if (cmd === 'chart') return chartCommand(rest);
  if (cmd === 'guide') return guideCommand(rest);
  if (cmd === 'check') return (await import('./quality/cli.ts')).checkCommand(rest);
  if (cmd === 'judge') return (await import('./judge/cli.ts')).judgeCommand(rest);
  if (cmd === 'motion') return (await import('./motion/cli.ts')).motionCommand(rest);
  if (cmd === 'auth') return authCommand(rest);
  if (cmd === 'pin') return pinCommand(rest);
  if (cmd === 'probe') return probeCommand(rest);
  if (cmd === 'review') return reviewCommand(rest);
  if (cmd === 'ui') return uiCommand(rest);
  console.error(USAGE);
  return cmd ? 2 : 0;
}

/**
 * Exits once stdout and stderr have flushed. Writes to a pipe are asynchronous in Node, and a bare
 * process.exit() dropped everything past the first 8,191 bytes of `ariadne queue list --json | ...`.
 * An empty write's callback runs after every write before it.
 */
function exitFlushed(code: number): void {
  let left = 2;
  const done = (): void => {
    if (--left === 0) process.exit(code);
  };
  process.stdout.write('', done);
  process.stderr.write('', done);
}

main(process.argv.slice(2)).then(
  (code) => exitFlushed(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    // A strict parseArgs refusal (unknown option, missing value) is a usage error: exit 2.
    const code = (err as { code?: unknown })?.code;
    exitFlushed(typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS') ? 2 : 1);
  },
);
