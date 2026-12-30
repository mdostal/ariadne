// `ariadne contrast --config <file> <runDir|graph.json> ...` (PANT-1388): the post-crawl contrast pass
// (src/contrast.ts). It revisits the snapshot's states by entry URL in the probe browser
// (src/crawl/probe-browser.ts), so it obeys the config like a crawl does (robots.txt, allowed origins,
// excludeRoutes, the polite pauses, GET/HEAD/OPTIONS only) and takes the crawl lock.
import { parseArgs } from 'node:util';
import { join } from 'node:path';
import { loadConfig, validate } from '../config.ts';
import { CONTRAST_SKIPS, coverageText, runContrast } from '../contrast.ts';
import { acquireLock } from '../lock.ts';
import { readGraphJson } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const CONTRAST_USAGE =
  `  ariadne contrast --config <file> <runDir|graph.json> [--out <contrast.json>] [--max-states N] [--session-limit SEC]
                (revisits each state by its entry URL, per theme, inside the crawl safety layers: docs/measures.md)`;

/** Exit codes: 0 report written (complete or partial), 2 usage; any error is the CLI's exit 1. */
export async function contrastCommand(rest: string[]): Promise<number> {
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
    const skipped = CONTRAST_SKIPS.filter((k) => r.skipped[k] > 0).map((k) => `${r.skipped[k]} ${k}`).join(', ');
    console.log(`contrast: ${outFile} (${r.finishedAt ? 'complete' : 'partial, run again to resume'}; states skipped: ${skipped || 'none'}; requests blocked: ${r.blockedRequests})`);
    // A failure count only speaks for the states audited, so it is never printed without them.
    console.log(`contrast: ${coverageText(r.coverage!)}`);
  } finally {
    release();
  }
  return 0;
}
