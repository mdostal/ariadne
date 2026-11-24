#!/usr/bin/env node
// ariadne crawl --config <file> --viewport <name> [--resume <runDir>] [--app-version <v>] [--max-states N] ...
// ariadne summarize <graph.json> [--out <file.md>] [--top N]
// ariadne chart <runDir|graph.json>... --out <dir> [--config <target config>] [--title T] [--no-layout]
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadConfig, validate } from './config.ts';
import { crawl } from './crawler.ts';
import { acquireLock } from './lock.ts';
import { readGraphJson } from './store.ts';
import { loadChartConfig } from './chart-config.ts';
import { buildSite } from './chart-site.ts';
import { summaryMarkdown } from './summary.ts';

const USAGE = `Usage:
  ariadne crawl --config <file> --viewport <desktop|phone|...> [--resume <runDir>] [--app-version <v>]
                [--max-states N] [--max-depth N] [--time-limit SEC] [--per-route-cap N] [--session-limit SEC]
  ariadne summarize <graph.json> [--out <file.md>] [--top N]
  ariadne chart <runDir|graph.json>... --out <dir> [--config <target config>] [--title <text>] [--no-layout]`;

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
    const release = acquireLock(undefined, `${cfg.target}/${cfg.role.name}/${values.viewport}`);
    try {
      const { graph, runDir } = await crawl({
        config: cfg,
        viewport: values.viewport!,
        resumeDir: values.resume,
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
  if (cmd === 'chart') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        config: { type: 'string' },
        title: { type: 'string' },
        'no-layout': { type: 'boolean', default: false },
      },
    });
    if (!positionals.length || !values.out) {
      console.error(USAGE);
      return 2;
    }
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const { files } = await buildSite({
      runs: positionals,
      outDir: values.out,
      config: loadChartConfig(values.config),
      title: values.title,
      ariadneVersion: pkg.version,
      noLayout: values['no-layout'],
      log: (m) => console.log(m),
    });
    console.log(`chart: ${values.out}/index.html (${files.length} files)`);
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
