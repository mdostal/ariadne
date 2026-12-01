// `ariadne contrast --config <file> <runDir|graph.json> ...` (PANT-1388): the post-crawl contrast pass
// (src/contrast.ts). Disabled: the pass revisits the target in a browser that is not behind the crawl
// safety layers yet (see CONTRAST_ENABLED), so this command refuses before it reads the config, takes
// the crawl lock or starts a browser. The handler below the refusal is main's, kept for the port.
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { loadConfig, validate } from '../config.ts';
import { CONTRAST_DISABLED_MESSAGE, CONTRAST_ENABLED, runContrast } from '../contrast.ts';
import { acquireLock } from '../lock.ts';
import { readGraphJson } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const CONTRAST_USAGE =
  `  ariadne contrast --config <file> <runDir|graph.json> [--out <contrast.json>] [--max-states N] [--session-limit SEC]
                (disabled: ${CONTRAST_DISABLED_MESSAGE})`;

/** Exit codes: 1 while contrast is disabled; then 0 report written, 2 usage. */
export async function contrastCommand(rest: string[]): Promise<number> {
  if (!CONTRAST_ENABLED) {
    console.error(CONTRAST_DISABLED_MESSAGE);
    return 1;
  }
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
    console.error(`Usage:\n${CONTRAST_USAGE}`);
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
