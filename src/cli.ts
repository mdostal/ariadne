#!/usr/bin/env node
// ariadne crawl --config <file> --viewport <name> [--resume <runDir>] [--app-version <v>] [--max-states N] ...
// ariadne summarize <graph.json> [--out <file.md>] [--top N]
import { parseArgs } from 'node:util';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadConfig, validate } from './config.ts';
import { crawl, resumeDirFor } from './crawler.ts';
import { acquireLock } from './lock.ts';
import { readGraphJson } from './store.ts';
import { summaryMarkdown } from './summary.ts';

const USAGE = `Usage:
  ariadne crawl --config <file> --viewport <desktop|phone|...> [--resume <runDir>] [--app-version <v>]
                [--max-states N] [--max-depth N] [--time-limit SEC] [--per-route-cap N] [--session-limit SEC]
  ariadne summarize <graph.json> [--out <file.md>] [--top N]`;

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
