// What the manifest-driven browser specs under ui/e2e need from the root-side readers, as one JSON
// object on stdout (story mobile-projects-harness).
//
//   node --import tsx scripts/ui-quality/browser-inputs.ts [--seed-index <instance>/seed-index.json]
//
// Playwright compiles every file it loads from ui/ (a CommonJS package) to CommonJS, and
// scripts/ui-quality/manifest.ts is an ES module that needs import.meta, so a spec cannot import the
// loader. It runs this script instead (ui/e2e/mobile/inputs.ts), and the manifest keeps one reader:
// the C1 entries and the C15 sizes come from manifest.ts, the C9 thresholds from thresholds.ts, and the
// page states from the instance's copy of the C16 seed index.
//
// Output (schema 1): sizes (C15), thresholds (C9), primary_fallback (C1), manifest_sha256, seed_id (of the index, or null) and
// views: one per C1 entry with its id, kind, route, seed, sizes, checks, tests, primary, exceptions,
// check_sizes (for each listed check, where it runs: manifest.ts sizesForCheck) and, with an index,
// page_states: [{ name, key, clock, params, path }] in the entry's order, `path` being the route filled
// from the params (manifest.ts fillRoute). Exit 1 with a message on stderr when a reader refuses a file,
// a cross-reference is invalid, or a page-state key is missing from the index.
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crossReferences, fillRoute, loadSizes, loadThresholds, loadViews, manifestSha256, PRIMARY_FALLBACK, sizesForCheck, THRESHOLDS_PATH } from './manifest.ts';
import { readThresholds } from './thresholds.ts';

const MAX_INDEX_BYTES = 1024 * 1024;

export interface BrowserPageState { name: string; key: string; clock: 'static' | 'restamped'; params: Record<string, string>; path: string }
export interface BrowserView {
  id: string; kind: string; route: string; seed: string; sizes: string[]; checks: number[]; tests: string[]; primary: string;
  exceptions: { check: number; selector: string; rule: string; mirror: string }[];
  check_sizes: Record<string, string[]>;
  page_states: BrowserPageState[] | null;
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads the C16 seed index: sets.<set>.<key> = { params: {name: string}, clock: static | restamped }. */
export function readSeedIndex(path: string): { seed_id: string; sets: Record<string, Record<string, { params: Record<string, string>; clock: 'static' | 'restamped' }>> } {
  const st = statSync(path);
  if (!st.isFile()) throw new Error(`${path}: not a regular file`);
  if (st.size > MAX_INDEX_BYTES) throw new Error(`${path}: over ${MAX_INDEX_BYTES} bytes`);
  const doc: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isMap(doc) || doc.schema !== 1) throw new Error(`${path}: not a seed index of schema 1`);
  if (typeof doc.seed_id !== 'string' || !/^[0-9a-f]{64}$/.test(doc.seed_id)) throw new Error(`${path}: seed_id is not 64 hex characters`);
  if (!isMap(doc.sets)) throw new Error(`${path}: sets is not an object`);
  for (const [set, keys] of Object.entries(doc.sets)) {
    if (!isMap(keys)) throw new Error(`${path}: sets.${set} is not an object`);
    for (const [key, e] of Object.entries(keys)) {
      if (!isMap(e) || !isMap(e.params) || (e.clock !== 'static' && e.clock !== 'restamped')) throw new Error(`${path}: sets.${set}.${key} is not { params, clock: static | restamped }`);
      for (const [p, v] of Object.entries(e.params)) if (typeof v !== 'string') throw new Error(`${path}: sets.${set}.${key}.params.${p} is not a string`);
    }
  }
  return doc as ReturnType<typeof readSeedIndex>;
}

export function browserInputs(opts: { seedIndexPath?: string } = {}) {
  const sizes = loadSizes();
  const thresholds = readThresholds();
  const manifestThresholds = loadThresholds(THRESHOLDS_PATH);
  const entries = loadViews({ sizes, thresholdsPath: THRESHOLDS_PATH });
  const report = crossReferences(entries, { sizes, thresholdsPath: THRESHOLDS_PATH, seedIndexPath: opts.seedIndexPath });
  const invalid = report.filter((r) => r.status === 'invalid');
  if (invalid.length > 0) throw new Error(`invalid cross-references: ${invalid.map((r) => `${r.view} ${r.kind} ${r.ref} (${r.reason ?? ''})`).join('; ')}`);
  const index = opts.seedIndexPath ? readSeedIndex(opts.seedIndexPath) : null;
  const views: BrowserView[] = entries.map((e) => ({
    id: e.id, kind: e.kind, route: e.route, seed: e.seed, sizes: e.sizes, checks: e.checks, tests: e.tests, primary: e.primary,
    exceptions: e.exceptions,
    check_sizes: Object.fromEntries(e.checks.map((c) => [`check-${c}`, sizesForCheck(e, c, manifestThresholds)])),
    page_states: index === null ? null : Object.entries(e.page_states).map(([name, key]) => {
      const entry = index.sets[e.seed]?.[key];
      if (!entry) throw new Error(`${e.id}: page state ${key} is not under sets.${e.seed} in ${opts.seedIndexPath}`);
      return { name, key, clock: entry.clock, params: entry.params, path: fillRoute(e.route, entry.params) };
    }),
  }));
  return { schema: 1, sizes, thresholds, primary_fallback: PRIMARY_FALLBACK, manifest_sha256: manifestSha256(), seed_id: index?.seed_id ?? null, views };
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  let seedIndexPath: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--seed-index' && args[i + 1]) seedIndexPath = args[++i];
    else {
      process.stderr.write(`browser-inputs: unknown argument ${JSON.stringify(args[i])}; usage: browser-inputs.ts [--seed-index <path>]\n`);
      process.exit(2);
    }
  }
  try {
    process.stdout.write(`${JSON.stringify(browserInputs({ seedIndexPath }))}\n`);
  } catch (e) {
    process.stderr.write(`browser-inputs: ${(e as Error).message}\n`);
    process.exit(1);
  }
}
