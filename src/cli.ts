#!/usr/bin/env node
// ariadne crawl --config <file> --viewport <name> [--resume <runDir>] [--app-version <v>] [--max-states N] ...
// ariadne summarize <graph.json> [--out <file.md>] [--top N]
// ariadne measure <run-dir> [--show] [--json] [--top N]
import { parseArgs } from 'node:util';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadConfig, validate } from './config.ts';
import { crawl, resumeDirFor } from './crawler.ts';
import { acquireLock } from './lock.ts';
import { CliError, printEnvelope, type CliEnvelope } from './cli/json.ts';
import { measureRun } from './measure/index.ts';
import { requiresRemeasure } from './measure/scores.ts';
import { rankStates, readScoresFileAtPath, scoresStalenessAtPath, UnsupportedScoresError, type RankedState } from './read/scores.ts';
import { NotFoundError } from './read/validate.ts';
import { readGraphJson } from './store.ts';
import { summaryMarkdown } from './summary.ts';

const USAGE = `Usage:
  ariadne crawl --config <file> --viewport <desktop|phone|...> [--resume <runDir>] [--app-version <v>]
                [--max-states N] [--max-depth N] [--time-limit SEC] [--per-route-cap N] [--session-limit SEC]
  ariadne summarize <graph.json> [--out <file.md>] [--top N]
  ariadne measure <run-dir> [--show] [--json] [--top N]`;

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
 * required. Either way the ranking is read back through src/read. Never takes the crawl lock.
 */
function measureCommand(rest: string[]): number {
  const json = rest.includes('--json');
  const fail = (code: CliError['code'], message: string, exit = 1): number => {
    if (json) printEnvelope<MeasureData>({ ok: false, error: { code, message } });
    else console.error(message);
    return exit;
  };
  let values: { show?: boolean; json?: boolean; top?: string };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: { show: { type: 'boolean' }, json: { type: 'boolean' }, top: { type: 'string', default: '20' } },
    }));
  } catch (e) {
    return fail('invalid-config', `${(e as Error).message}\n${USAGE}`, 2);
  }
  const top = Number(values.top);
  if (positionals.length !== 1 || !Number.isInteger(top) || top < 1) return fail('invalid-config', USAGE, 2);
  const runDir = positionals[0];
  try {
    if (!values.show) measureRun(runDir);
    const scores = readScoresFileAtPath(runDir);
    if (scores === null) throw new CliError('not-found', `No scores.json in ${runDir}; run \`ariadne measure ${runDir}\` first`);
    const stale = scoresStalenessAtPath(runDir, scores);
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
    return fail('internal', e instanceof Error ? e.message : String(e));
  }
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (cmd === 'crawl') {
    const { values } = parseArgs({
      args: rest,
      options: {
        config: { type: 'string' },
        viewport: { type: 'string', default: 'desktop' },
        resume: { type: 'string' },
        'app-version': { type: 'string' },
        'max-states': { type: 'string' },
        'max-depth': { type: 'string' },
        'time-limit': { type: 'string' },
        'per-route-cap': { type: 'string' },
        'session-limit': { type: 'string' },
      },
    });
    if (!values.config) {
      console.error(USAGE);
      return 2;
    }
    const cfg = loadConfig(values.config);
    if (values['max-states']) cfg.budget.maxStates = Number(values['max-states']);
    if (values['max-depth']) cfg.budget.maxDepth = Number(values['max-depth']);
    if (values['time-limit']) cfg.budget.timeLimitSec = Number(values['time-limit']);
    if (values['per-route-cap']) cfg.budget.perRouteCap = Number(values['per-route-cap']);
    validate(cfg);
    // Checked before the lock is taken: a resume directory outside the runs root is refused.
    const resumeDir = values.resume ? resumeDirFor(cfg, values.resume) : undefined;
    const release = acquireLock(undefined, `${cfg.target}/${cfg.role.name}/${values.viewport}`);
    try {
      const { graph, runDir } = await crawl({
        config: cfg,
        viewport: values.viewport!,
        resumeDir,
        appVersion: values['app-version'],
        sessionLimitSec: values['session-limit'] ? Number(values['session-limit']) : undefined,
      });
      console.log(`graph: ${runDir}/graph.json, ${runDir}/graph.sqlite (${graph.snapshot.status})`);
    } finally {
      release();
    }
    return 0;
  }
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
    const md = summaryMarkdown(readGraphJson(positionals[0]), Number(values.top));
    if (values.out) {
      mkdirSync(dirname(values.out), { recursive: true });
      writeFileSync(values.out, md);
    } else process.stdout.write(md);
    return 0;
  }
  if (cmd === 'measure') return measureCommand(rest);
  console.error(USAGE);
  return cmd ? 2 : 0;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
