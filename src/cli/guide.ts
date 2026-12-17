// `ariadne guide route|serve|mcp --config <file> <runDir|graph.json>...` (PANT-1391): answers "how do
// I get to X" from finished snapshots (src/guide.ts, src/guide-server.ts, src/guide-mcp.ts,
// docs/guide.md). Reads graph.json only: no lock, no crawl, no browser.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { loadConfig, validate } from '../config.ts';
import { routeText } from '../guide.ts';
import { serveMcp } from '../guide-mcp.ts';
import { ask, createGuideServer, listen } from '../guide-server.ts';
import { readGraphJson } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const GUIDE_USAGE =
  `  ariadne guide route --config <file> <runDir|graph.json>... --goal <text> [--from <url|signature>]
                      [--role <r>] [--viewport <v>] [--json]
  ariadne guide serve --config <file> <runDir|graph.json>... [--host H] [--port N]
  ariadne guide mcp   --config <file> <runDir|graph.json>...`;

/** Exit codes: 0 answered (or the server stopped); 3 `route` found no route; 2 usage; 1 a refused question. */
export async function guideCommand(rest: string[]): Promise<number> {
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
    console.error(`Usage:\n${GUIDE_USAGE}`);
    return 2;
  }
  const cfg = validate(loadConfig(values.config));
  const graphs = positionals.map((p) => readGraphJson(graphPaths(p)[0]));
  const svc = { graphs, settings: cfg };
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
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
