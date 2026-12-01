#!/usr/bin/env node
// ariadne crawl --config <file> --viewport <name> [--resume <runDir>] [--app-version <v>] [--max-states N] ...
// ariadne auth --config <file>
// ariadne diff <old runDir|graph.json> <new runDir|graph.json> [--out diff.md] [--json f] [--expect-route RE]... [--fail-on-notable]
// ariadne summarize <graph.json> [--out <file.md>] [--top N]
// ariadne contrast --config <file> <runDir|graph.json> [--out contrast.json] [--max-states N] [--session-limit SEC]
// ariadne measure --config <file> <runDir|graph.json> [--contrast <file>] [--out measures.json] [--md <file>] [--top N]
// ariadne report --config <file> --html <file> [--md <file>] [--title T] [--note text]... <runDir|measures.json>[=label]...
// ariadne chart <runDir|graph.json>... --out <dir> [--config <target config>] [--title T] [--no-layout]
// ariadne guide route|serve|mcp --config <file> <runDir|graph.json>... (see docs/guide.md)
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readContrast, runContrast } from './contrast.ts';
import { measure } from './measure.ts';
import { measuresMarkdown, writeMeasuresSqlite } from './measure-out.ts';
import { writeFileAtomic } from './store.ts';
import { loadChartConfig } from './chart-config.ts';
import { buildSite } from './chart-site.ts';
import { loadConfig, validate } from './config.ts';
import { crawl } from './crawler.ts';
import { signInTestUser } from './auth.ts';
import { acquireLock } from './lock.ts';
import { readGraphJson } from './store.ts';
import { summaryMarkdown } from './summary.ts';
import { diffGraphs, diffIsNotable, diffMarkdown } from './diff.ts';
import { routeText } from './guide.ts';
import { ask, createGuideServer, listen } from './guide-server.ts';
import { serveMcp } from './guide-mcp.ts';
import { buildReport, reportHtml, reportMarkdown } from './report.ts';
import type { MeasuresReport } from './measure.ts';

const USAGE = `Usage:
  ariadne crawl --config <file> --viewport <desktop|phone|...> [--resume <runDir>] [--app-version <v>]
                [--max-states N] [--max-depth N] [--time-limit SEC] [--per-route-cap N] [--session-limit SEC]
  ariadne auth --config <file>            (sign the role's test user in; writes role.storageState)
  ariadne summarize <graph.json> [--out <file.md>] [--top N]
  ariadne diff <old runDir|graph.json> <new runDir|graph.json> [--out <diff.md>] [--json <diff.json>]
               [--expect-route <regex>]... [--title T] [--fail-on-notable]   (measures.json next to each graph is used if present)
  ariadne contrast --config <file> <runDir|graph.json> [--out <contrast.json>] [--max-states N] [--session-limit SEC]
  ariadne measure --config <file> <runDir|graph.json> [--contrast <contrast.json>] [--out <measures.json>]
                  [--md <measures.md>] [--top N] [--no-sqlite]
  ariadne report --config <file> --html <report.html> [--md <report.md>] [--title T] [--note text]...
                 [--top N] <runDir|measures.json>[=label] ...   (runs from \`ariadne measure\`)
  ariadne chart <runDir|graph.json>... --out <dir> [--config <target config>] [--title <text>] [--no-layout]
  ariadne guide route --config <file> <runDir|graph.json>... --goal <text> [--from <url|signature>]
                      [--role <r>] [--viewport <v>] [--json]
  ariadne guide serve --config <file> <runDir|graph.json>... [--host H] [--port N]
  ariadne guide mcp   --config <file> <runDir|graph.json>...`;

/** A run directory or a graph.json path -> [graph.json path, run directory]. */
function graphPaths(p: string): [string, string] {
  return existsSync(p) && statSync(p).isDirectory() ? [join(p, 'graph.json'), p] : [p, dirname(p)];
}

function writeOut(path: string | undefined, text: string): void {
  if (!path) {
    process.stdout.write(text);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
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
  if (cmd === 'auth') {
    const { values } = parseArgs({ args: rest, options: { config: { type: 'string' } } });
    if (!values.config) {
      console.error(USAGE);
      return 2;
    }
    const cfg = validate(loadConfig(values.config));
    const release = acquireLock(undefined, `auth ${cfg.target}/${cfg.role.name}`);
    try {
      const r = await signInTestUser(cfg);
      console.log(`storageState: ${r.storageState}${r.tier ? ` (tier ${r.tier})` : ''}`);
    } finally {
      release();
    }
    return 0;
  }
  if (cmd === 'diff') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        json: { type: 'string' },
        title: { type: 'string' },
        'expect-route': { type: 'string', multiple: true },
        'fail-on-notable': { type: 'boolean', default: false },
      },
    });
    if (positionals.length !== 2) {
      console.error(USAGE);
      return 2;
    }
    const [[ga, da], [gb, db]] = positionals.map(graphPaths);
    const measures = (dir: string) => (existsSync(join(dir, 'measures.json')) ? (JSON.parse(readFileSync(join(dir, 'measures.json'), 'utf8')) as MeasuresReport) : null);
    const d = diffGraphs(readGraphJson(ga), readGraphJson(gb), { measuresOld: measures(da), measuresNew: measures(db), expectRoutes: values['expect-route'] ?? [] });
    if (values.json) writeOut(values.json, JSON.stringify(d, null, 2) + '\n');
    writeOut(values.out, diffMarkdown(d, values.title));
    return values['fail-on-notable'] && diffIsNotable(d) ? 4 : 0;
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
  if (cmd === 'contrast') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        config: { type: 'string' },
        out: { type: 'string' },
        'max-states': { type: 'string' },
        'session-limit': { type: 'string' },
      },
    });
    if (!values.config || !positionals[0]) {
      console.error(USAGE);
      return 2;
    }
    const cfg = validate(loadConfig(values.config));
    const [graphFile, runDir] = graphPaths(positionals[0]);
    const graph = readGraphJson(graphFile);
    const outFile = values.out ?? join(runDir, 'contrast.json');
    const release = acquireLock(undefined, `contrast ${cfg.target}/${graph.snapshot.role}/${graph.snapshot.viewport.name}`);
    try {
      const r = await runContrast({
        config: cfg,
        graph,
        outFile,
        maxStates: values['max-states'] ? Number(values['max-states']) : undefined,
        sessionLimitSec: values['session-limit'] ? Number(values['session-limit']) : undefined,
      });
      console.log(`contrast: ${outFile} (${r.finishedAt ? 'complete' : 'partial, run again to resume'})`);
    } finally {
      release();
    }
    return 0;
  }
  if (cmd === 'measure') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        config: { type: 'string' },
        contrast: { type: 'string' },
        out: { type: 'string' },
        md: { type: 'string' },
        top: { type: 'string', default: '20' },
        'no-sqlite': { type: 'boolean', default: false },
      },
    });
    if (!values.config || !positionals[0]) {
      console.error(USAGE);
      return 2;
    }
    const cfg = validate(loadConfig(values.config));
    const [graphFile, runDir] = graphPaths(positionals[0]);
    const graph = readGraphJson(graphFile);
    const contrastFile = values.contrast ?? join(runDir, 'contrast.json');
    const contrast = existsSync(contrastFile) ? readContrast(contrastFile) : null;
    if (values.contrast && !contrast) throw new Error(`no contrast report at ${values.contrast}`);
    const report = measure(graph, cfg.measure, contrast, cfg.safety.allowedOrigins);
    const outFile = values.out ?? join(runDir, 'measures.json');
    writeFileAtomic(outFile, JSON.stringify(report, null, 2));
    const sqlite = join(runDir, 'graph.sqlite');
    if (!values['no-sqlite'] && existsSync(sqlite)) writeMeasuresSqlite(report, sqlite, contrast);
    writeOut(values.md, measuresMarkdown(report, Number(values.top), contrast));
    if (values.md) console.log(`measures: ${outFile}, ${values.md}`);
    return 0;
  }
  if (cmd === 'report') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        config: { type: 'string' },
        html: { type: 'string' },
        md: { type: 'string' },
        title: { type: 'string' },
        note: { type: 'string', multiple: true },
        top: { type: 'string', default: '15' },
      },
    });
    if (!values.config || !values.html || !positionals.length) {
      console.error(USAGE);
      return 2;
    }
    const cfg = validate(loadConfig(values.config));
    const runs = positionals.map((p) => {
      const eq = p.lastIndexOf('=');
      const path = eq > 0 ? p.slice(0, eq) : p;
      const file = existsSync(path) && statSync(path).isDirectory() ? join(path, 'measures.json') : path;
      if (!existsSync(file)) throw new Error(`no measures at ${file}; run \`ariadne measure\` first`);
      const measures = JSON.parse(readFileSync(file, 'utf8')) as MeasuresReport;
      return { label: eq > 0 ? p.slice(eq + 1) : `${measures.role} · ${measures.viewport}`, measures };
    });
    const model = buildReport(runs, {
      title: values.title ?? `${cfg.target}: screens and flows to simplify`,
      epics: cfg.measure.epics,
      topScreens: Number(values.top),
      notes: values.note ?? [],
    });
    writeOut(values.html, reportHtml(model));
    if (values.md) writeOut(values.md, reportMarkdown(model));
    console.log(`report: ${values.html}${values.md ? `, ${values.md}` : ''}`);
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
    const target = values.config ? validate(loadConfig(values.config)) : null;
    const { files } = await buildSite({
      runs: positionals,
      outDir: values.out,
      config: loadChartConfig(values.config),
      measureConfig: target?.measure,
      allowedOrigins: target?.safety.allowedOrigins,
      title: values.title,
      ariadneVersion: pkg.version,
      noLayout: values['no-layout'],
      log: (m) => console.log(m),
    });
    console.log(`chart: ${values.out}/index.html (${files.length} files)`);
    return 0;
  }
  if (cmd === 'guide') {
    const [sub, ...args] = rest;
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        config: { type: 'string' },
        goal: { type: 'string' },
        from: { type: 'string' },
        role: { type: 'string' },
        viewport: { type: 'string' },
        json: { type: 'boolean', default: false },
        host: { type: 'string' },
        port: { type: 'string' },
      },
    });
    if (!['route', 'serve', 'mcp'].includes(sub) || !values.config || !positionals.length || (sub === 'route' && !values.goal)) {
      console.error(USAGE);
      return 2;
    }
    const cfg = validate(loadConfig(values.config));
    const graphs = positionals.map((p) => readGraphJson(graphPaths(p)[0]));
    const svc = { graphs, settings: cfg };
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    if (sub === 'route') {
      const r = ask(svc, { goal: values.goal, from: values.from, role: values.role, viewport: values.viewport });
      if (!r.ok) {
        console.error(r.error);
        return 1;
      }
      process.stdout.write((values.json ? JSON.stringify(r.answer, null, 2) : routeText(r.answer)) + '\n');
      return r.answer.found ? 0 : 3;
    }
    if (sub === 'mcp') {
      // stdout is the protocol channel; nothing else may print there.
      await serveMcp({ ...svc, driftLog: cfg.guide.server.driftLog || null, version: pkg.version });
      return 0;
    }
    const server = createGuideServer({ ...svc, server: cfg.guide.server, log: (m) => console.log(m) });
    const base = await listen(server, values.host ?? cfg.guide.server.host, values.port ? Number(values.port) : cfg.guide.server.port);
    console.log(`guide: ${base} (${graphs.length} snapshot${graphs.length === 1 ? '' : 's'}; try ${base}/route?goal=...)`);
    await new Promise<void>((resolve) => {
      const stop = () => server.close(() => resolve());
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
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
