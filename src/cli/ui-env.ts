// The environment `ariadne ui` gives the standalone UI server. The UI bundles src/read, so it cannot
// know where the repo is at run time (its code is copied into ui/.next/standalone); the CLI, which is
// never bundled, computes the roots and hands them over here.
import { resolve } from 'node:path';
import { ariadneHome, runsRoot } from '../paths.ts';

/**
 * The child's environment: `base` without HOST, HOSTNAME and ARIADNE_UI_HOST, then HOSTNAME=127.0.0.1
 * (SEC MAJ-2), the port, the roots and ARIADNE_BIN. ARIADNE_CURVES_REPO is kept when `base` sets it
 * to an absolute path, else it is `repoRoot`/curves (the committed curves of this checkout). ARIADNE_REPO_ROOT is
 * `repoRoot`, for the motion demo host the UI server starts (story motion-offer-page); an inherited
 * ARIADNE_MOTION_DEMO_ORIGIN is dropped (that host publishes its own).
 */
export function uiServerEnv(base: NodeJS.ProcessEnv, o: { port: number; repoRoot: string; cliEntry: string }): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  delete env.HOST;
  delete env.HOSTNAME;
  delete env.ARIADNE_UI_HOST;
  // Only the demo host the UI server itself starts may name the demo origin: an inherited value would drive frame-src
  // and the frames' src even when that host did not start (security review I5).
  delete env.ARIADNE_MOTION_DEMO_ORIGIN;
  const given = base.ARIADNE_CURVES_REPO;
  Object.assign(env, {
    HOSTNAME: '127.0.0.1',
    PORT: String(o.port),
    ARIADNE_HOME: ariadneHome(),
    ARIADNE_RUNS: runsRoot(),
    ARIADNE_CURVES_REPO: given && given.startsWith('/') ? given : resolve(o.repoRoot, 'curves'),
    ARIADNE_BIN: o.cliEntry,
    // The demo host inside the UI server reads configs/ and its frame assets from here (src/motion/demo-host.ts).
    ARIADNE_REPO_ROOT: resolve(o.repoRoot),
    NEXT_TELEMETRY_DISABLED: '1',
    NODE_ENV: 'production',
  });
  return env;
}
