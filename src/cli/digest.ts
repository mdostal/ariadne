// `ariadne digest --config <file> <runDir|graph.json> ...` (PANT-1388; `ariadne measure` on main
// before the merge into ui-complexity-scoring, where `measure` is src/measure). Reads graph.json and
// writes measures.json, a markdown digest and the measures tables in graph.sqlite (src/digest.ts,
// src/digest-out.ts, docs/measures.md). Takes no lock and starts no browser.
//
// `--contrast <file>` joins that contrast report (`ariadne contrast`, src/contrast.ts); without it,
// a contrast.json in the run directory is joined when there is one. Either way it only reads a file.
// So is results.json, the crawler's result-goal probe (src/result-goal.ts), for flows with `goal.result`.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, validate } from '../config.ts';
import { readContrast } from '../contrast.ts';
import { measure } from '../digest.ts';
import { measuresMarkdown, writeMeasuresSqlite } from '../digest-out.ts';
import { readResults } from '../result-goal.ts';
import { readGraphJson, writeFileAtomic } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const DIGEST_USAGE =
  `  ariadne digest --config <file> <runDir|graph.json> [--contrast <contrast.json>] [--out <measures.json>] [--md <measures.md>] [--top N] [--no-sqlite]
                (one weighted 0-100 score per screen, key flows and dead ends: docs/measures.md;
                 joins <runDir>/contrast.json when present)`;

function writeOut(path: string | undefined, text: string): void {
  if (!path) {
    process.stdout.write(text);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Exit codes: 0 digest written; 2 usage; any error (a `--contrast` file that is missing) is the CLI's exit 1. */
export function digestCommand(rest: string[]): number {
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
    console.error(`Usage:\n${DIGEST_USAGE}`);
    return 2;
  }
  const cfg = validate(loadConfig(values.config));
  const [graphFile, runDir] = graphPaths(positionals[0]);
  const graph = readGraphJson(graphFile);
  const contrastFile = values.contrast ?? join(runDir, 'contrast.json');
  const contrast = existsSync(contrastFile) ? readContrast(contrastFile) : null;
  if (values.contrast && !contrast) throw new Error(`no contrast report at ${values.contrast}`);
  // flow-result-goal: the crawler's result probe (results.json next to graph.json), when there is one.
  const results = readResults(runDir, graph.snapshot.id);
  const report = measure(graph, cfg.measure, contrast, cfg.safety.allowedOrigins, results);
  const outFile = values.out ?? join(runDir, 'measures.json');
  writeFileAtomic(outFile, JSON.stringify(report, null, 2));
  const sqlite = join(runDir, 'graph.sqlite');
  if (!values['no-sqlite'] && existsSync(sqlite)) writeMeasuresSqlite(report, sqlite, contrast);
  writeOut(values.md, measuresMarkdown(report, Number(values.top), contrast));
  if (values.md) console.log(`measures: ${outFile}, ${values.md}`);
  return 0;
}
