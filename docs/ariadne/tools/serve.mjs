// Starts the built app in ui/ with made-up sample data, so `ariadne pages` can measure its screens.
// Nothing here crawls, reads a real run folder or calls the real CLI. Build the app first: npm run build --prefix ui
//
//   node docs/ariadne/tools/serve.mjs <full|empty> <port>
//
// full   the fixed sample sets the UI's own tests use (worst-case set and motion offer), whose ids never change
// empty  the same app before the first crawl
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SERVER = join(REPO, 'ui', '.next', 'standalone', 'ui', 'server.js');
const [kind, port] = process.argv.slice(2);
if (!['full', 'empty'].includes(kind) || !Number(port)) {
  console.error('usage: node docs/ariadne/tools/serve.mjs <full|empty> <port>');
  process.exit(2);
}
if (!existsSync(SERVER)) throw new Error('ui/.next/standalone is missing: run npm run build --prefix ui first');

const temp = mkdtempSync(join(tmpdir(), 'ariadne-pages-app-'));
const home = join(temp, 'home');
const runs = join(temp, 'runs');
let app;
const stop = () => {
  app?.kill();
  rmSync(temp, { recursive: true, force: true });
};
process.on('exit', stop);
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
for (const dir of [home, runs]) mkdirSync(dir, { mode: 0o700 });

// Only what node needs, and folders inside the temporary one: no tokens, no real home.
const env = {
  PATH: process.env.PATH, HOME: temp, TMPDIR: temp, TZ: 'UTC', NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
  HOSTNAME: '127.0.0.1', PORT: port, ARIADNE_HOST_ROOT: temp, ARIADNE_HOME: home, ARIADNE_RUNS: runs, ARIADNE_REPO_ROOT: REPO,
  ARIADNE_CURVES_REPO: join(REPO, 'test', 'fixtures', 'curves'),
  ARIADNE_BIN: join(REPO, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne'), ARIADNE_STUB_LOG: join(temp, 'stub.log'),
};

/** Runs one of the UI tests' own data generators. */
function make(name, args) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', `ui/e2e/fixtures/${name}`, ...args], { cwd: REPO, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${name} failed:\n${r.stderr}`);
}

if (kind === 'full') {
  // The worst-case set copies one picture from a source snapshot. A crawl would make it; the repo's preview picture will do.
  const source = join(runs, 'source');
  mkdirSync(source, { mode: 0o700 });
  copyFileSync(join(REPO, '.github', 'social-preview.png'), join(source, 'start.png'));
  const screenshot = { path: 'start.png', kind: 'viewport', format: 'png', width: 1280, height: 640, scrollX: 0, scrollY: 0 };
  writeFileSync(join(source, 'graph.json'), JSON.stringify({ states: [{ parent: null, screenshot }] }));
  make('make-worst-case-set.ts', [runs, home, 'source']);
  make('make-motion-offer.ts', [runs]);
  rmSync(source, { recursive: true });
}

app = spawn(process.execPath, [SERVER], { cwd: join(REPO, 'ui'), env, stdio: 'inherit' });
app.on('exit', (code) => process.exit(code ?? 1));
