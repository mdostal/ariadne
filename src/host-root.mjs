// The host root: the one folder every write of the dev and test tooling stays under (the host rule).
//
//   ARIADNE_HOST_ROOT, when set (an absolute path; scripts/env.sh exports the one it resolved),
//   else /pantheon when that folder exists (the owner's host, "dragon"),
//   else <repo>/.scratch/host (gitignored), so a fresh checkout on any machine works as is.
//
// Every default that scripts/env.sh and the check scripts use derives from it: TMPDIR is
// <root>/scratch/tmp, ARIADNE_HOME <root>/shared/ariadne/home and so on, so on dragon they are the
// same /pantheon paths as before the root existed. scripts/env.sh resolves the root the same way in
// shell; test/host-rule.test.ts checks that both agree.
//
// Plain JavaScript (with host-root.d.mts for TypeScript) so the .mjs check scripts can import it
// without tsx.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The owner's host root, used when it exists and ARIADNE_HOST_ROOT is not set. */
export const DRAGON_ROOT = '/pantheon';

/** The repository this file belongs to. */
export const REPO_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The fallback root on any machine without /pantheon. */
export const LOCAL_ROOT = join(REPO_DIR, '.scratch', 'host');

/** `p` made absolute with links in its existing part followed (like `realpath -m`). */
export function canonicalPath(p) {
  let probe = resolve(p);
  const tail = [];
  for (;;) {
    if (existsSync(probe)) return join(realpathSync.native(probe), ...tail);
    const up = dirname(probe);
    if (up === probe) return join(probe, ...tail);
    tail.unshift(basename(probe));
    probe = up;
  }
}

function isDir(p) {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The host root (canonical, no trailing slash). Throws when ARIADNE_HOST_ROOT is set to a relative
 * path or to the filesystem root.
 */
export function hostRoot(env = process.env) {
  const set = env.ARIADNE_HOST_ROOT;
  if (set) {
    if (!isAbsolute(set)) throw new Error(`ARIADNE_HOST_ROOT=${set} is not an absolute path`);
    const root = canonicalPath(set);
    if (root === sep) throw new Error('ARIADNE_HOST_ROOT=/ is not allowed: every path would be under it');
    return root;
  }
  if (isDir(DRAGON_ROOT)) return DRAGON_ROOT;
  return canonicalPath(LOCAL_ROOT);
}

/** `p` resolves (`..` folded, links not followed) strictly below `root`. */
export function underHostRoot(p, root = hostRoot()) {
  return typeof p === 'string' && p !== '' && resolve(p).startsWith(`${root}${sep}`);
}

/** `p` resolves strictly below `root` with links in its existing part followed. */
export function realUnderHostRoot(p, root = hostRoot()) {
  return typeof p === 'string' && p !== '' && canonicalPath(p).startsWith(`${root}${sep}`);
}

/**
 * The defaults scripts/env.sh exports, derived from the root. On dragon (root /pantheon) these are
 * byte-identical to the values env.sh hard-coded before the root existed.
 */
export function hostDefaults(root = hostRoot()) {
  return {
    TMPDIR: join(root, 'scratch', 'tmp'),
    ARIADNE_HOME: join(root, 'shared', 'ariadne', 'home'),
    PLAYWRIGHT_BROWSERS_PATH: join(root, 'scratch', 'ms-playwright'),
    npm_config_cache: join(root, 'cache', 'npm'),
    UV_CACHE_DIR: join(root, 'cache', 'uv'),
    ARIADNE_SANDBOX_HOME: join(root, 'scratch', 'ariadne', 'sandbox-home'),
  };
}
