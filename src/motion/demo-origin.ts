// The demo host's origin and paths (story motion-offer-page, D8, D24), apart from src/motion/demo-host.ts so the
// UI's proxy and pages can read them without loading node:http. No imports and nothing computed at load: the few
// file checks below (privateDemoAvailable and the resolvers the host shares) take node:fs, node:path and node:os
// from process.getBuiltinModule when they are called, so a client bundle that imports a constant from here pulls in
// no Node module, and no path is ever computed from import.meta.url.
//
// src/motion/demo-host.ts starts the host inside the UI server process (ui/instrumentation.ts) and publishes its
// origin in process.env.ARIADNE_MOTION_DEMO_ORIGIN. The app's CSP gains `frame-src <that origin>` from it
// (ui/lib/security-headers.ts), and the offer page builds each demo frame's src from it and the paths below.

/** The environment variable the demo host publishes its origin in. */
export const DEMO_ORIGIN_ENV = 'ARIADNE_MOTION_DEMO_ORIGIN';

/** An origin the demo host can have: http, 127.0.0.1, a port and nothing else. */
const DEMO_ORIGIN_RE = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/;

/** True when `v` is http://127.0.0.1:<port> with a port from 1 to 65535. */
export function isDemoOrigin(v: unknown): v is string {
  const m = typeof v === 'string' ? v.match(DEMO_ORIGIN_RE) : null;
  return m !== null && Number(m[1]) <= 65535;
}

/**
 * The running demo host's origin (http://127.0.0.1:<port>), or null when none is running in this process. Never the
 * app's own port (PORT): a private frame (allow-same-origin) on the app's origin would defeat its sandbox.
 */
export function demoHostOrigin(): string | null {
  const v = process.env[DEMO_ORIGIN_ENV];
  if (!isDemoOrigin(v)) return null;
  const app = typeof process === 'object' ? process.env.PORT : undefined;
  return app !== undefined && new URL(v).port === app ? null : v;
}

/** The embed view of one public catalogue option: /public/<commit>/embed/<option id>[?motion=reduce]. */
export function demoEmbedPath(commit: string, optionId: string, opts: { reduce: boolean }): string {
  return `/public/${encodeURIComponent(commit)}/embed/${encodeURIComponent(optionId)}${opts.reduce ? '?motion=reduce' : ''}`;
}

/**
 * The embed view of one private entry: the private package's demo page (demo/index.html), served at a path that
 * names the entry, only while the judge's checkout is present. The page decides its own anchors, so the offer page
 * frames `${privateDemoPath(id)}#${id}`.
 */
export function privateDemoPath(entryId: string): string {
  return `/private/embed/${encodeURIComponent(entryId)}`;
}

/** The iframe sandbox of a public option's frame: scripts in an opaque origin (the host sends ACAO * on public files). */
export const publicDemoSandbox = 'allow-scripts';
/**
 * The iframe sandbox of a private entry's frame, and of nothing else: scripts with the demo host's own origin, so the
 * private demo page loads its modules same-origin and no private file ever needs Access-Control-Allow-Origin. That
 * origin is the loopback host's, never the app's.
 */
export const privateDemoSandbox = 'allow-scripts allow-same-origin';

/** The environment variable that names the repo root for the UI server (`ariadne ui` sets it). */
export const REPO_ROOT_ENV = 'ARIADNE_REPO_ROOT';
/** The frame assets, relative to the repo root. */
export const FRAME_ASSET_DIR = ['src', 'motion', 'demo-host'] as const;
/** The private package's demo page, relative to the package (packages/motion-transitions at the pin). */
export const PRIVATE_DEMO_PAGE = ['demo', 'index.html'] as const;

const SHA_RE = /^[0-9a-f]{40}$/;
/** A pin path in the repo (as readMotionCataloguePin allows it): letters, digits, . _ - and /, no `..`, no .git. */
const REPO_PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

type Fs = typeof import('node:fs');
type Path = typeof import('node:path');
type Os = typeof import('node:os');

/** node:fs, node:path and node:os, taken when called (never at load), or null outside Node. */
function nodeModules(): { fs: Fs; path: Path; os: Os } | null {
  const get = typeof process === 'object' && typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule : null;
  if (!get) return null;
  return { fs: get('node:fs') as Fs, path: get('node:path') as Path, os: get('node:os') as Os };
}

function isDirectory(fs: Fs, p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(fs: Fs, p: string): boolean {
  try {
    return fs.lstatSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * The repo root the host reads configs/ and its frame assets from: `given`, else ARIADNE_REPO_ROOT, else the working
 * directory or the nearest folder above it that holds configs/motion-catalogue.json and src/motion/demo-host/frame.js
 * (the standalone server runs in ui/.next/standalone/ui). Null when none is found.
 */
export function findDemoRepoRoot(given?: string): string | null {
  const n = nodeModules();
  if (n === null) return null;
  const { fs, path } = n;
  if (given) return path.resolve(given);
  const env = process.env[REPO_ROOT_ENV];
  if (env && path.isAbsolute(env) && !env.includes('\0')) return path.resolve(env);
  const looksLikeRoot = (d: string) => fs.existsSync(path.join(d, 'configs', 'motion-catalogue.json')) && fs.existsSync(path.join(d, ...FRAME_ASSET_DIR, 'frame.js'));
  for (let d = process.cwd(), up = ''; d !== up; up = d, d = path.resolve(d, '..')) if (looksLikeRoot(d)) return d;
  return null;
}

/** ARIADNE_HOME, else ~/.ariadne: what ariadneHome() in src/paths.ts returns (that module imports Node at load). */
export function demoAriadneHome(): string | null {
  const n = nodeModules();
  return n === null ? null : n.path.resolve(process.env.ARIADNE_HOME || n.path.join(n.os.homedir(), '.ariadne'));
}

/**
 * The private motion package folder in the judge's checkout (configs/dostal-tools.json's ref and motion path, found
 * as findCheckout in src/judge/dostal-tools.ts finds it, without running git and without importing that module), or
 * null when the checkout is not here or holds neither demo/ nor dist/.
 */
export function privatePackageDir(repoRoot: string, home: string): string | null {
  const n = nodeModules();
  if (n === null) return null;
  const { fs, path } = n;
  let ref: unknown;
  let motion: unknown;
  try {
    ({ ref, motion } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'configs', 'dostal-tools.json'), 'utf8')) as { ref?: unknown; motion?: unknown });
  } catch {
    return null;
  }
  if (typeof ref !== 'string' || !SHA_RE.test(ref) || typeof motion !== 'string' || !REPO_PATH_RE.test(motion) || motion.split('/').some((p) => p.startsWith('.'))) return null;
  const override = process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  const dir = override ? path.resolve(override) : path.join(home, 'deps', 'dostal-tools-internal', ref);
  const pkg = path.join(dir, ...motion.split('/'));
  return isDirectory(fs, path.join(pkg, 'demo')) || isDirectory(fs, path.join(pkg, 'dist')) ? pkg : null;
}

/**
 * True when the demo host can serve the private demo page: the judge's checkout is found and its package holds
 * demo/index.html as a regular file. Synchronous and cheap (a few stat calls and one small JSON read); every path is
 * resolved at the call. The page frames private entries only when this is true.
 */
export function privateDemoAvailable(opts: { repoRoot?: string; home?: string } = {}): boolean {
  const n = nodeModules();
  if (n === null) return false;
  const repoRoot = findDemoRepoRoot(opts.repoRoot);
  const home = opts.home ?? demoAriadneHome();
  if (repoRoot === null || home === null) return false;
  const pkg = privatePackageDir(repoRoot, home);
  return pkg !== null && isFile(n.fs, n.path.join(pkg, ...PRIVATE_DEMO_PAGE));
}
