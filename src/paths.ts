// Where Ariadne keeps its files, and the only helpers that may create them.
//
// Roots come from the environment (scripts/env.sh sets them under /pantheon on the owner's host), never from
// request input. Every name that becomes part of a path is a slug (SLUG_RE), every path built from
// one goes through confine(), and everything Ariadne creates under ARIADNE_HOME or the runs root is
// private: directories 0700 (ensurePrivateDir), files 0600 (writePrivateAtomic).
import { randomBytes } from 'node:crypto';
import {
  chmodSync, closeSync, fchmodSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

/** The one rule for names that become path segments: target, role name, viewport name. */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isSlug(v: unknown): v is string {
  return typeof v === 'string' && SLUG_RE.test(v);
}

export class PathEscapeError extends Error {}

// The roots are runtime data directories, read at request time, never code. The
// `turbopackIgnore` comments tell the UI's Next build (which bundles src/read, and so this file) not
// to trace them: without them Turbopack cannot scope a path built from the environment and copies
// the whole project into the standalone output (D8, packaging half). They change nothing at run time.

/** ARIADNE_HOME, else ~/.ariadne. Holds the crawl lock and, later, targets, queue, jobs, curves, ratings and secrets. */
export function ariadneHome(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.ARIADNE_HOME || join(homedir(), '.ariadne'));
}

/** The directory that holds one sub-directory per snapshot: ARIADNE_RUNS, else the config's outDir, else ./runs. */
export function runsRoot(cfgOutDir?: string): string {
  return resolve(/*turbopackIgnore: true*/ process.env.ARIADNE_RUNS || cfgOutDir || 'runs');
}

/**
 * ARIADNE_CURVES_REPO: the repo's committed curves/ directory, the read-only second curves source
 * (D7 part 2). Read at run time, never derived from the code's own location: the UI's standalone
 * build is copied elsewhere, and a path resolved at build time would point inside it. Only an
 * absolute path to an existing directory counts; anything else (unset, relative, missing, not a
 * directory) is null: no repo source. `ariadne ui` sets it for the UI server; the CLI computes it.
 */
export function curvesRepoDir(): string | null {
  const v = /*turbopackIgnore: true*/ process.env.ARIADNE_CURVES_REPO;
  if (!v || !isAbsolute(v) || v.includes('\0')) return null;
  try {
    return statSync(/*turbopackIgnore: true*/ v).isDirectory() ? resolve(/*turbopackIgnore: true*/ v) : null;
  } catch {
    return null;
  }
}

/** Real path of `abs`, where the part that does not exist yet is taken as written. */
function realOfNearest(abs: string): string {
  const tail: string[] = [];
  for (let cur = abs; ; cur = dirname(cur)) {
    let exists = true;
    try {
      lstatSync(cur);
    } catch (e) {
      // ENOTDIR: an ancestor is a file, so this part cannot exist; keep walking up.
      if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      exists = false;
    }
    // realpath throws for a dangling or looping symlink: there is no way to tell where a write
    // through it would land, so the caller refuses the path. The native one: Node's own collapses a
    // `..` inside a link's target before it follows the links in front of it, the file system does not.
    if (exists) {
      try {
        return join(realpathSync.native(cur), ...tail);
      } catch (e) {
        // Removed between the lstat and the realpath (another process released a lock file): it is
        // simply missing now, so keep walking up. Still there means a dangling or looping link: refused.
        if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        let still = true;
        try {
          lstatSync(cur);
        } catch {
          still = false;
        }
        if (still) throw e;
      }
    }
    if (dirname(cur) === cur) return abs;
    tail.unshift(basename(cur));
  }
}

/**
 * True when `p` has a `..` component. It means two things: path.resolve() and path.join() collapse it before any link
 * is followed, the file system applies it after (`link/..` is the parent of the link's target). Such a path is not
 * checked and then written: it is refused.
 */
export const hasParentComponent = (p: string): boolean => p.split(sep).includes('..');

/**
 * The one path a write is both checked at and made at: absolute, links in the existing part followed. Null when there
 * is no such path (a `..` component, or a dangling or looping link).
 */
export function writeTarget(p: string): string | null {
  if (hasParentComponent(p)) return null;
  try {
    return realOfNearest(resolve(p));
  } catch {
    return null;
  }
}

/**
 * True when `a` and `b` resolve to the same folder or one lies inside the other, links in the existing
 * part of each followed. A path with no single reading (writeTarget) counts as overlapping.
 */
export function pathsOverlap(a: string, b: string): boolean {
  const ra = writeTarget(a);
  const rb = writeTarget(b);
  if (ra === null || rb === null) return true;
  const inside = (x: string, root: string) => x.startsWith(root.endsWith(sep) ? root : root + sep);
  return ra === rb || inside(ra, rb) || inside(rb, ra);
}

/**
 * Returns the absolute form of `p` (relative paths resolve against `root`) when it stays inside
 * `root`, and throws PathEscapeError otherwise. "Inside" is decided on real paths: `..` segments
 * and symlinks in the existing part of the path are followed before the comparison.
 */
export function confine(root: string, p: string): string {
  const rootAbs = resolve(root);
  if (p.includes('\0')) throw new PathEscapeError(`Path contains a NUL byte (root ${rootAbs})`);
  const abs = resolve(rootAbs, p);
  let realRoot: string;
  let real: string;
  try {
    realRoot = realOfNearest(rootAbs);
    real = realOfNearest(abs);
  } catch (e) {
    throw new PathEscapeError(`Cannot resolve ${abs} under ${rootAbs}: ${(e as Error).message}`);
  }
  if (real !== realRoot && !real.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep)) {
    throw new PathEscapeError(`${p} resolves outside ${rootAbs}`);
  }
  return abs;
}

/** A path under ARIADNE_HOME, e.g. homePath('targets', target) or homePath('queue'). Never creates anything. */
export function homePath(...parts: string[]): string {
  const home = ariadneHome();
  return confine(home, join(home, ...parts));
}

/**
 * Creates `path` (and any missing parents) with mode 0700 and returns it. A directory that already
 * exists, belongs to the current user and is readable or writable by anyone else is tightened to
 * 0700, so the result does not depend on the umask or on who created it first. Call it only on
 * directories Ariadne owns (ARIADNE_HOME and what is below it, run directories): never on a shared
 * directory such as TMPDIR.
 */
export function ensurePrivateDir(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const st = statSync(path);
  if ((st.mode & 0o077) !== 0 && st.uid === process.getuid?.()) chmodSync(path, 0o700);
  return path;
}

/**
 * The runs root for a crawl (runsRoot), made 0700 when the role is signed in (round-2 review N12): a
 * signed-in run's pages, screenshots and logs show the test user's data, so no folder above them may be
 * open to others. An existing root of ours is narrowed to 0700; a signed-out run leaves it as it is.
 */
export function crawlRunsRoot(cfg: { outDir?: string; role: { signIn?: unknown; storageState?: string | null } }): string {
  const root = runsRoot(cfg.outDir);
  if (cfg.role.signIn || cfg.role.storageState) ensurePrivateDir(root);
  return root;
}

/** ARIADNE_HOME/secrets, created 0700 on first use. Epic 2 keeps storageState files and sign-in values only here. */
export function secretsDir(): string {
  return ensurePrivateDir(homePath('secrets'));
}

/**
 * Creates `path` exclusively (fails with EEXIST when it exists) with mode 0600 and returns the open
 * file descriptor. Missing parent directories are created 0700; existing ones keep their mode.
 */
export function openPrivateExclusive(path: string): number {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const fd = openSync(path, 'wx', 0o600);
  try {
    fchmodSync(fd, 0o600); // the mode argument is masked by the umask; this is not
  } catch (e) {
    closeSync(fd);
    rmSync(path, { force: true });
    throw e;
  }
  return fd;
}

/**
 * Atomic private write: a crash mid-write never leaves a half-written file behind, and the file is
 * 0600 whatever the umask is. Missing parent directories are created 0700; existing ones keep
 * their mode (use ensurePrivateDir on directories Ariadne owns).
 */
export function writePrivateAtomic(path: string, data: string | Uint8Array): void {
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  const fd = openPrivateExclusive(tmp);
  try {
    try {
      writeFileSync(fd, data);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** writePrivateAtomicPieces buffers this many bytes (about) before each write call. */
const PIECES_WRITE_BYTES = 1 << 20;

/**
 * writePrivateAtomic for a file given as a sequence of string pieces, produced lazily (a generator
 * may do work, and heartbeat, between pieces): they are written in order, about 1 MiB per write
 * call, so neither the whole text nor one long write call is needed. `beforeRename` is called once
 * the temp file is closed, just before it is renamed over `path` (a heartbeat: on btrfs a rename over
 * an existing file starts writeback of the new one and can block). Same guarantees: 0600, and a
 * crash or a throw from `pieces` never leaves a half-written file at `path`.
 */
export function writePrivateAtomicPieces(path: string, pieces: Iterable<string>, beforeRename?: () => void): void {
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  const fd = openPrivateExclusive(tmp);
  try {
    try {
      let buf: string[] = [];
      let size = 0;
      const flush = (): void => {
        if (size > 0) writeFileSync(fd, buf.join(''));
        buf = [];
        size = 0;
      };
      for (const piece of pieces) {
        buf.push(piece);
        size += piece.length;
        if (size >= PIECES_WRITE_BYTES) flush();
      }
      flush();
    } finally {
      closeSync(fd);
    }
    beforeRename?.();
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
