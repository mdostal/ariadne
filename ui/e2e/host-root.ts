// The host root for the UI's Playwright configs and specs: the same rule as src/host-root.mjs
// (ARIADNE_HOST_ROOT, else /pantheon when it exists, else <repo>/.scratch/host). Its own copy because
// Playwright loads ui/ TypeScript as CommonJS, where src/host-root.mjs's import.meta cannot load.
// test/host-rule.test.ts checks that both agree.
import fs from "node:fs";
import path from "node:path";

/** `p` made absolute with links in its existing part followed (like `realpath -m`). */
function canonical(p: string): string {
  let probe = path.resolve(p);
  const tail: string[] = [];
  for (;;) {
    if (fs.existsSync(probe)) return path.join(fs.realpathSync.native(probe), ...tail);
    const up = path.dirname(probe);
    if (up === probe) return path.join(probe, ...tail);
    tail.unshift(path.basename(probe));
    probe = up;
  }
}

export function hostRoot(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.ARIADNE_HOST_ROOT;
  if (set) {
    if (!path.isAbsolute(set)) throw new Error(`ARIADNE_HOST_ROOT=${set} is not an absolute path`);
    const root = canonical(set);
    if (root === path.sep) throw new Error("ARIADNE_HOST_ROOT=/ is not allowed: every path would be under it");
    return root;
  }
  try {
    if (fs.statSync("/pantheon").isDirectory()) return "/pantheon";
  } catch {
    // no /pantheon: not the owner's host
  }
  return canonical(path.resolve(__dirname, "..", "..", ".scratch", "host"));
}

/** `p` resolves (`..` folded, links not followed) strictly below `root`. */
export function underHostRoot(p: string | undefined | null, root: string = hostRoot()): boolean {
  return typeof p === "string" && p !== "" && path.resolve(p).startsWith(`${root}${path.sep}`);
}

/** `p` resolves strictly below `root` with links in its existing part followed. */
export function realUnderHostRoot(p: string | undefined | null, root: string = hostRoot()): boolean {
  return typeof p === "string" && p !== "" && canonical(p).startsWith(`${root}${path.sep}`);
}
