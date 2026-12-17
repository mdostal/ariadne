// `ariadne chart <runDir|graph.json>... --out <dir> ...` (PANT-1389): builds the static chart site
// (src/chart-site.ts, docs/chart.md). Reads finished snapshots only: no lock, no crawl.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadChartConfig } from '../chart-config.ts';
import { buildSite } from '../chart-site.ts';
import { loadConfig, validate } from '../config.ts';

export const CHART_USAGE = '  ariadne chart <runDir|graph.json>... --out <dir> [--config <target config>] [--title <text>] [--no-layout]';

/** Exit codes: 0 site written; 2 usage. */
export async function chartCommand(rest: string[]): Promise<number> {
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
    console.error(`Usage:\n${CHART_USAGE}`);
    return 2;
  }
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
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
