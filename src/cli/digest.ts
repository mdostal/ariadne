// `ariadne digest --config <file> <runDir|graph.json> ...` (PANT-1388; `ariadne measure` on main
// before the merge into ui-complexity-scoring, where `measure` is src/measure). Reads graph.json and
// writes measures.json, a markdown digest and the measures tables in graph.sqlite (src/digest.ts,
// src/digest-out.ts, docs/measures.md). Takes no lock and starts no browser.
//
// `--contrast <file>` is refused while the contrast pass is disabled (CONTRAST_ENABLED in
// src/contrast.ts). A contrast.json already in the run directory is still joined: that only reads a file.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, validate } from '../config.ts';
import { CONTRAST_DISABLED_MESSAGE, CONTRAST_ENABLED, readContrast } from '../contrast.ts';
import { measure } from '../digest.ts';
import { measuresMarkdown, writeMeasuresSqlite } from '../digest-out.ts';
import { readGraphJson, writeFileAtomic } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const DIGEST_USAGE =
  `  ariadne digest --config <file> <runDir|graph.json> [--out <measures.json>] [--md <measures.md>] [--top N] [--no-sqlite]
                (one weighted 0-100 score per screen, key flows and dead ends: docs/measures.md;
                 --contrast <contrast.json> is refused: ${CONTRAST_DISABLED_MESSAGE})`;

function writeOut(path: string | undefined, text: string): void {
  if (!path) {
    process.stdout.write(text);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Exit codes: 0 digest written; 2 usage; 1 `--contrast` while contrast is disabled, or any error. */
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
  if (values.contrast !== undefined && !CONTRAST_ENABLED) {
    console.error(CONTRAST_DISABLED_MESSAGE);
    return 1;
  }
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
  const report = measure(graph, cfg.measure, contrast, cfg.safety.allowedOrigins);
  const outFile = values.out ?? join(runDir, 'measures.json');
  writeFileAtomic(outFile, JSON.stringify(report, null, 2));
  const sqlite = join(runDir, 'graph.sqlite');
  if (!values['no-sqlite'] && existsSync(sqlite)) writeMeasuresSqlite(report, sqlite, contrast);
  writeOut(values.md, measuresMarkdown(report, Number(values.top), contrast));
  if (values.md) console.log(`measures: ${outFile}, ${values.md}`);
  return 0;
}
