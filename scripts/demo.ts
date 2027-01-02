// `npm run demo`: see Ariadne work in a few minutes, with no app of your own.
//
// Starts the local fixture app that the test suite crawls (test/fixtures/server.ts, 127.0.0.1 only),
// crawls it at desktop and phone size, measures every screen and builds the chart. Everything lands
// in the runs root (ARIADNE_RUNS, else ./runs, which is git-ignored). Nothing leaves this machine.
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFixture } from '../test/fixtures/server.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runs = resolve(process.env.ARIADNE_RUNS || join(repo, 'runs'));
const demoDir = join(runs, 'demo');
mkdirSync(demoDir, { recursive: true });

/** Runs the CLI as a child. Async on purpose: the fixture app answers from this process's event loop. */
async function ariadne(args: string[]): Promise<void> {
  console.log(`\n$ ariadne ${args.join(' ')}`);
  const child = spawn(process.execPath, [join(repo, 'bin/ariadne.js'), ...args], {
    stdio: 'inherit',
    env: { ...process.env, ARIADNE_RUNS: runs },
  });
  const code = await new Promise<number | null>((done) => child.on('close', done));
  if (code !== 0) throw new Error(`ariadne ${args[0]} exited ${code}`);
}

/** The newest crawl set of the demo target. */
function newestDemoSet(): string {
  const sets = join(runs, 'sets');
  const ids = readdirSync(sets).filter((d) => d.startsWith('demo-'));
  if (ids.length === 0) throw new Error(`no demo crawl set under ${sets}`);
  return ids.sort((a, b) => statSync(join(sets, b)).mtimeMs - statSync(join(sets, a)).mtimeMs)[0];
}

const fx = await startFixture();
try {
  const config = join(demoDir, 'demo.json');
  writeFileSync(config, `${JSON.stringify({
    target: 'demo',
    startUrl: fx.v2Url,
    role: { name: 'visitor' },
    budget: { maxStates: 25, maxDepth: 3, timeLimitSec: 600 },
    politeness: { actionDelayMs: 250, maxLoadAvg: 0 },
  }, null, 2)}\n`);
  console.log(`Fixture app: ${fx.v2Url}`);

  await ariadne(['crawl', '--config', config, '--viewports', 'desktop,mobile']);
  const set = newestDemoSet();
  await ariadne(['measure', set, '--top', '10']);
  const members = readdirSync(runs).filter((d) => d.startsWith('demo-') && statSync(join(runs, d, 'graph.json'), { throwIfNoEntry: false }));
  await ariadne(['chart', ...members.map((d) => join(runs, d)), '--out', join(demoDir, 'chart'), '--config', config]);

  console.log(`
Done. Crawl set: ${set}
  Chart:  open ${join(demoDir, 'chart', 'index.html')}
  Review: npx ariadne ui   (http://127.0.0.1:3200, after: npm --prefix ui ci && npm --prefix ui run build)`);
} finally {
  await fx.close();
}
