// The dostal-tools dependency of `ariadne judge` (docs/judge.md): a pinned checkout of mdostal/dostal-tools-internal.
// Ariadne holds no copy of its code. configs/dostal-tools.json names the repo and the commit; the checkout lives in
// <ARIADNE_HOME>/deps/dostal-tools-internal/<ref> (scripts/dostal-tools.sh fetches it), or wherever
// ARIADNE_DOSTAL_TOOLS_DIR points. The repo is private, so a checkout may be missing: callers then report the
// part as skipped with the reason, never as a finding.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homePath } from '../paths.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PIN_FILE = join(REPO_ROOT, 'configs', 'dostal-tools.json');

export interface DostalToolsPin {
  repo: string;
  ref: string;
  tag?: string;
  /** Path of the motion package inside the checkout. */
  motion: string;
  /** Path of the compliance check script inside the checkout. */
  compliance: string;
  /** Path of the CTA check script inside the checkout. */
  cta: string;
}

export class DostalToolsError extends Error {}

export function readPin(file = PIN_FILE): DostalToolsPin {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new DostalToolsError(`${file} cannot be read: ${(e as Error).message}`);
  }
  const p = raw as Partial<DostalToolsPin>;
  if (typeof p.repo !== 'string' || typeof p.ref !== 'string' || !/^[0-9a-f]{40}$/.test(p.ref)
    || typeof p.motion !== 'string' || typeof p.compliance !== 'string' || typeof p.cta !== 'string') {
    throw new DostalToolsError(`${file}: needs repo, ref (a full commit SHA), motion, compliance and cta`);
  }
  // Each script path is relative, inside the checkout, in / form: not empty (that would run the checkout folder
  // itself), not absolute, no .. segment, no backslash and no drive letter.
  for (const [key, rel] of [['motion', p.motion], ['compliance', p.compliance], ['cta', p.cta]] as const) {
    if (!rel.trim() || rel.startsWith('/') || rel.includes('\\') || /^[A-Za-z]:/.test(rel) || rel.split('/').includes('..')) {
      throw new DostalToolsError(`${file}: ${key} ${JSON.stringify(rel)} must be a path inside the checkout`);
    }
  }
  return p as DostalToolsPin;
}

export interface Checkout {
  dir: string;
  pin: DostalToolsPin;
  /** The commit the checkout is at (git rev-parse HEAD), or null when it is not a git checkout. */
  head: string | null;
  /** True when head equals the pinned ref. */
  pinned: boolean;
}

/** The checkout to use, or a reason it cannot be used. Never fetches anything. */
export function findCheckout(pin: DostalToolsPin = readPin()): Checkout | { missing: string } {
  const dir = process.env.ARIADNE_DOSTAL_TOOLS_DIR ? resolve(process.env.ARIADNE_DOSTAL_TOOLS_DIR) : homePath('deps', 'dostal-tools-internal', pin.ref);
  if (!existsSync(join(dir, pin.motion, 'package.json')) && !existsSync(join(dir, pin.compliance)) && !existsSync(join(dir, pin.cta))) {
    return { missing: `no dostal-tools-internal checkout at ${dir} (run scripts/dostal-tools.sh, which needs access to the private repo, or set ARIADNE_DOSTAL_TOOLS_DIR)` };
  }
  const r = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const head = r.status === 0 ? r.stdout.trim() : null;
  return { dir, pin, head, pinned: head === pin.ref };
}

/** The parts of @dostal/motion-transitions the judge calls (the package's own types stay in its repo). */
export interface MotionModule {
  VERSION: string;
  DETECTORS_VERSION: string;
  /** Catalogue kind of each transition id, from the package's CATALOG (0.1.5 and later); empty for an older package. */
  kinds: Record<string, string>;
  /**
   * Display name of each transition id, from the package's CATALOG entries that carry a string name (`ariadne motion
   * offer` lists private entries by it). Optional so an injected module may leave it out; loadMotion always sets it.
   */
  names?: Record<string, string>;
  /**
   * The transition ids whose implementation lives in the private package itself: every CATALOG entry except those whose
   * implementation.package is 'dostal-tools/motion-kit' (public pieces the package also lists, D24). `ariadne motion
   * offer` lists only these as private entries (it walks `kinds`, so an id here with no kind is never listed; an id on
   * two rows counts as private if either row is the package's own). Optional so an injected module may leave it out
   * (then every id with a kind counts); loadMotion always sets it.
   */
  privateIds?: string[];
  /**
   * Story motion-picks-apply (D-G): the class selector string of each transition the package itself implements (CATALOG
   * entries whose implementation.package is PRIVATE_MOTION_PACKAGE), from implementation.css and nothing else: no
   * code, no export names. `ariadne motion apply` writes a private pick as the package's CSS import line and these
   * class names only. Optional so an injected module may leave it out; loadMotion always sets it.
   */
  classSelectors?: ReadonlyMap<string, string>;
  auditMotion(pages: unknown[]): MotionAuditLike;
  fromAriadneGraph(g: unknown): unknown[];
}

export interface MotionOptionLike {
  transition: string;
  name: string;
  screen: string;
  route?: string;
  impact: number;
  confidence: 'high' | 'medium' | 'low';
  score: number;
  presence: 'present' | 'missing' | 'not-checked';
  controls: { key?: string; role: string; name: string }[];
  matched: number;
  why: string;
  use: string;
}

export interface MotionAuditLike {
  schema: number;
  kind: string;
  version: string;
  detectors_version: string;
  facts: 'stored' | 'live';
  screens: { screen: string; route?: string; title?: string; options: MotionOptionLike[]; present: string[] }[];
  ranked: MotionOptionLike[];
  totals: Record<string, { screens: number; controls: number; present: number }>;
}

/** The implementation.package of the package's CATALOG entries that are public dostal-tools motion-kit pieces. */
export const PUBLIC_KIT_PACKAGE = 'dostal-tools/motion-kit';
/** The implementation.package of the transitions the private package implements itself (D24). */
export const PRIVATE_MOTION_PACKAGE = '@dostal/motion-transitions';

/** Imports the motion package from the checkout (its built dist/, plain ESM). */
export async function loadMotion(c: Checkout): Promise<MotionModule> {
  const entry = join(c.dir, c.pin.motion, 'dist', 'index.js');
  if (!existsSync(entry)) throw new DostalToolsError(`${entry} not found`);
  const m = (await import(pathToFileURL(entry).href)) as Partial<MotionModule> & { CATALOG?: unknown };
  const cat = (await import(pathToFileURL(join(c.dir, c.pin.motion, 'dist', 'catalog.js')).href)) as { VERSION?: string; DETECTORS_VERSION?: string; CATALOG?: unknown };
  if (typeof m.auditMotion !== 'function' || typeof m.fromAriadneGraph !== 'function') {
    throw new DostalToolsError(`${entry} does not export auditMotion and fromAriadneGraph`);
  }
  const kinds: Record<string, string> = {};
  const names: Record<string, string> = {};
  const privateIds: string[] = [];
  const classSelectors = new Map<string, string>();
  for (const t of Array.isArray(cat.CATALOG) ? (cat.CATALOG as { id?: unknown; catalogueKind?: unknown; name?: unknown; implementation?: { package?: unknown; css?: unknown } }[]) : []) {
    if (typeof t?.id === 'string' && typeof t.catalogueKind === 'string' && t.catalogueKind) kinds[t.id] = t.catalogueKind;
    if (typeof t?.id === 'string' && typeof t.name === 'string' && t.name.trim()) names[t.id] = t.name;
    if (typeof t?.id === 'string' && t.implementation?.package !== PUBLIC_KIT_PACKAGE) privateIds.push(t.id);
    // implementation.css only (a class selector string), and only for the package's own transitions.
    if (typeof t?.id === 'string' && t.implementation?.package === PRIVATE_MOTION_PACKAGE && typeof t.implementation.css === 'string') classSelectors.set(t.id, t.implementation.css);
  }
  return {
    auditMotion: m.auditMotion, fromAriadneGraph: m.fromAriadneGraph, VERSION: String(cat.VERSION), DETECTORS_VERSION: String(cat.DETECTORS_VERSION), kinds, names, privateIds,
    classSelectors,
  };
}

/**
 * What a spawned dostal-tools script may see of the environment: a short allow-list, never the caller's whole
 * environment (which may hold CLERK_SECRET_KEY, GITHUB_TOKEN or any other credential). PATH, HOME, TMPDIR and the
 * locale; NODE_PATH, for Node to find modules; and what the compliance check needs to render pages and nothing more:
 * Playwright's browsers (PLAYWRIGHT_BROWSERS_PATH, and the XDG folders it and Chromium's font cache fall back to),
 * axe-core's override (AXE_CORE_PATH), the CA bundle (SSL_CERT_FILE), npm's global prefix and cache (it asks
 * `npm root -g` for a global Playwright) and the D-Bus setting scripts/env.sh makes (no session bus autolaunch).
 */
export const TOOL_ENV_KEYS: readonly string[] = [
  'PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'NODE_PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'AXE_CORE_PATH', 'SSL_CERT_FILE',
  'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME',
  'npm_config_prefix', 'NPM_CONFIG_PREFIX', 'npm_config_cache', 'DBUS_SESSION_BUS_ADDRESS',
];

/** The allow-listed part of `env` (TOOL_ENV_KEYS), for a spawned tool. */
export function toolEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of TOOL_ENV_KEYS) if (typeof env[k] === 'string') out[k] = env[k];
  return out;
}

/**
 * Runs prelaunch_check.py --format result-v1 for one URL (a headless Chromium render on the host; read only: it
 * never signs in, fills or submits). Returns the parsed result. `python` defaults to ARIADNE_PYTHON or python3.
 * The script sees only the allow-listed environment (toolEnv).
 */
export function runCompliance(c: Checkout, url: string, profile: string[], opts: { python?: string; timeoutMs?: number; noBrowser?: boolean } = {}): unknown {
  const script = join(c.dir, c.pin.compliance);
  if (!existsSync(script)) throw new DostalToolsError(`${script} not found`);
  const args = [script, url, '--format', 'result-v1'];
  if (profile.length) args.push('--profile', profile.join(','));
  if (opts.noBrowser) args.push('--no-browser');
  const python = opts.python ?? process.env.ARIADNE_PYTHON ?? 'python3';
  const r = spawnSync(python, args, { encoding: 'utf8', timeout: opts.timeoutMs ?? 15 * 60_000, maxBuffer: 64 * 1024 * 1024, cwd: dirname(script), env: toolEnv() });
  if (r.error) throw new DostalToolsError(`compliance check could not run: ${r.error.message}`);
  if (r.status !== 0) throw new DostalToolsError(`compliance check exited ${r.status}: ${(r.stderr || '').slice(-300)}`);
  try {
    return JSON.parse(r.stdout);
  } catch (e) {
    throw new DostalToolsError(`compliance check output is not JSON: ${(e as Error).message}`);
  }
}

/**
 * The one line of a tool's stderr worth keeping in a reason. For an uncaught Node error, the error's own line
 * ("TypeError: ..."): never the script location, the echoed source line, the caret or the stack. Otherwise the tool's
 * own last "cta_check: ..." line, else its last line that is none of those. Empty for empty stderr.
 */
export function toolMessage(stderr: string): string {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = (re: RegExp) => lines.filter((l) => re.test(l)).at(-1);
  return last(/^(?:Uncaught\s+)?(?:[A-Za-z_$][\w$]*)?(?:Error|Exception)\b(?:\s*\[[^\]]*\])?(?::|$)/)
    ?? last(/^cta_check\b/)
    ?? last(/^(?!at\s|file:\/\/|Node\.js v)(?![\s^~]+$)/)
    ?? '';
}

/** The CTA check said it needs a browser it does not have (exit 3). Graph mode should never need one. */
export class ToolUnavailable extends DostalToolsError {}

/**
 * Runs the CTA check in graph mode on one stored graph.json (no browser, no network: the tool reads the file only),
 * with `--primary` when a primary-actions file is given. Never passes a URL. Returns the parsed result (stdout); the
 * tool writes nothing else. Exit 2 is bad input, 3 a missing browser (ToolUnavailable), anything else unexpected.
 * `node` (tests only) replaces the Node binary that runs it. The script sees only the allow-listed environment (toolEnv).
 */
export function runCta(c: Checkout, graphFile: string, primaryFile: string | null, opts: { timeoutMs?: number; node?: string } = {}): unknown {
  const script = join(c.dir, c.pin.cta);
  if (!existsSync(script)) throw new DostalToolsError(`${c.pin.cta} not found in the dostal-tools checkout`);
  const args = [script, '--graph', graphFile];
  if (primaryFile) args.push('--primary', primaryFile);
  const timeout = opts.timeoutMs ?? 5 * 60_000;
  const r = spawnSync(opts.node ?? process.execPath, args, { encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, cwd: dirname(script), env: toolEnv() });
  if (r.error) {
    const code = (r.error as NodeJS.ErrnoException).code;
    throw new DostalToolsError(code === 'ETIMEDOUT' ? `CTA check ran past its time limit (${timeout} ms)` : `CTA check could not run: ${r.error.message}`);
  }
  const stderr = toolMessage(r.stderr || '').slice(0, 1000);
  if (r.signal) throw new DostalToolsError(`CTA check was stopped by ${r.signal}${stderr ? `: ${stderr}` : ''}`);
  if (r.status === 3) throw new ToolUnavailable('browser unavailable');
  if (r.status === 2) throw new DostalToolsError(`bad input${stderr ? `: ${stderr}` : ''}`);
  if (r.status !== 0) throw new DostalToolsError(`CTA check exited ${r.status}${stderr ? `: ${stderr}` : ''}`);
  try {
    return JSON.parse(r.stdout);
  } catch (e) {
    throw new DostalToolsError(`CTA check output is not JSON: ${(e as Error).message}`);
  }
}
