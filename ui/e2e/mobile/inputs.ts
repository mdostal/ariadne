// The view manifest (C1), the sizes (C15), the thresholds (C9) and the page states of the seed index
// (C16) for the manifest-driven browser specs. Playwright compiles what it loads from ui/ to CommonJS,
// and the root readers are ES modules, so they run in a child process
// (scripts/ui-quality/browser-inputs.ts, under node --import tsx) and this file parses its JSON. The
// manifest therefore keeps its one reader, scripts/ui-quality/manifest.ts. The result is cached per
// process (the config and each spec load it in the runner and in every worker).
import { spawnSync } from "node:child_process";
import path from "node:path";

export const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const SCRIPT = path.join(REPO_ROOT, "scripts", "ui-quality", "browser-inputs.ts");

export interface Size { width: number; height: number; scale: number; touch: boolean }
export interface PageState { name: string; key: string; clock: "static" | "restamped"; params: Record<string, string>; path: string }
export interface View {
  id: string;
  kind: "route" | "viewer" | "guide";
  route: string;
  seed: string;
  sizes: string[];
  checks: number[];
  tests: string[];
  primary: string;
  exceptions: { check: number; selector: string; rule: string; mirror: string }[];
  /** For each check the entry lists ("check-<n>"): the sizes it runs at (C9 check_sizes, else the entry's sizes). */
  check_sizes: Record<string, string[]>;
  /** Null when no seed index was passed. */
  page_states: PageState[] | null;
}
export interface Thresholds {
  schema: 1;
  source: string;
  sticky_max_fraction: Record<string, number | null>;
  exception_rules: Record<string, Record<string, unknown>>;
  check_sizes: Record<string, string[]>;
  [scalar: string]: unknown;
}
export interface BrowserInputs {
  schema: 1;
  sizes: Record<string, Size>;
  thresholds: Thresholds;
  primary_fallback: string;
  manifest_sha256: string;
  seed_id: string | null;
  views: View[];
}

const CACHE = Symbol.for("ariadne.ui-quality.browser-inputs");

/** Runs scripts/ui-quality/browser-inputs.ts and returns its output. Throws with its stderr when it refuses. */
export function loadBrowserInputs(seedIndexPath?: string): BrowserInputs {
  const g = globalThis as { [CACHE]?: Map<string, BrowserInputs> };
  const cache = (g[CACHE] ??= new Map());
  const key = seedIndexPath ?? "";
  const hit = cache.get(key);
  if (hit) return hit;
  // NODE_OPTIONS is dropped: a Playwright worker's own loader hooks must not reach the child.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, ...(seedIndexPath ? ["--seed-index", seedIndexPath] : [])], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) {
    throw new Error(`scripts/ui-quality/browser-inputs.ts failed (exit ${r.status ?? r.signal ?? r.error?.message}):\n${r.stderr.trim()}`);
  }
  const out = JSON.parse(r.stdout) as BrowserInputs;
  if (out.schema !== 1) throw new Error(`scripts/ui-quality/browser-inputs.ts printed schema ${String(out.schema)}, not 1`);
  cache.set(key, out);
  return out;
}

/** A C9 threshold by name: a scalar key or `sticky_max_fraction.<size>`; an unknown name throws. */
export function thresholdValue(t: Thresholds, name: string): number | null {
  const sticky = name.match(/^sticky_max_fraction\.([a-z][a-z0-9-]*)$/);
  if (sticky) {
    if (!(sticky[1] in t.sticky_max_fraction)) throw new Error(`thresholds: no threshold named "${name}"`);
    return t.sticky_max_fraction[sticky[1]];
  }
  if (name === "exception_rules.inline-link.min_px") return t.exception_rules["inline-link"].min_px as number | null;
  if (!(name in t) || ["schema", "source", "exception_rules", "check_sizes", "sticky_max_fraction"].includes(name)) {
    throw new Error(`thresholds: no threshold named "${name}"`);
  }
  return t[name] as number | null;
}
