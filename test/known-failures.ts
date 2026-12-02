// Known-failure files (contract C8) for node:test. The browser suites read the same files with
// ui/e2e/mobile/known-failures.ts (owned by mobile-projects-harness); this reader applies the same rule
// and field list for the checks that run under `npm test`, and imports nothing from ui/.
//
//   ui/e2e/known-failures/<family>/<view>.<check-id>.json   one file per view and check
//
// Rule: while a file exists, its check is expected to fail at the sizes it lists (and in its scheme,
// when one is set). A check that holds there while the file exists fails the run and names the file to
// delete. With no file, a failing check fails the run. A reader rejects an unknown schema and an
// unknown key. Only an assertion failure counts as the check failing: any other error (a crashed page,
// a broken scanner) is rethrown, file or no file.
import { AssertionError } from 'node:assert';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The folder the C8 families live in. */
export const KNOWN_FAILURES_ROOT = fileURLToPath(new URL('../ui/e2e/known-failures/', import.meta.url));

/** C8 field list, schema 1. Every key is required; no other key is allowed. */
export const C8_KEYS = ['schema', 'family', 'view', 'check', 'sizes', 'scheme', 'fix_story', 'recorded', 'note'] as const;
export const C8_FAMILIES = ['sweep', 'geometry', 'gesture-lazy', 'keyboard', 'a11y-tree', 'viewer-guide'] as const;
/** C15 size ids. */
export const C15_SIZES = ['desktop', 'desktop-suite', 'phone', 'tablet', 'tablet-landscape', 'half-window', 'reflow', 'zoom'] as const;
/** C1 view ids. */
export const C1_VIEWS = [
  'home', 'set', 'features', 'flows-table', 'flow-detail', 'suggestions', 'viewport-compare', 'states-table', 'state-detail',
  'app-overview', 'app-graph', 'progress', 'job', 'priorities', 'not-found', 'viewer-graph', 'viewer-table', 'guide-card',
] as const;

/** Families whose views are fixed: a file for any other view is rejected. */
export const FAMILY_VIEWS: Partial<Record<(typeof C8_FAMILIES)[number], readonly string[]>> = {
  'viewer-guide': ['viewer-graph', 'viewer-table', 'guide-card'],
};

export type SizeId = (typeof C15_SIZES)[number];
export type Scheme = 'light' | 'dark';

export interface KnownFailure {
  schema: 1;
  family: string;
  view: string;
  check: string;
  sizes: SizeId[];
  scheme: Scheme | null;
  fix_story: string;
  recorded: string;
  note: string;
}

const CHECK_RE = /^(check-(?:[1-9]|1[01])|[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)$/;

/** Parses and validates one C8 file. `family` is the folder it sits in, `name` its file name. */
export function parseKnownFailure(text: string, family: string, name: string): KnownFailure {
  const fail = (why: string): never => { throw new Error(`known-failure file ${family}/${name}: ${why}`); };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch (e) { return fail(`not JSON (${(e as Error).message})`); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('not an object');
  const o = raw as Record<string, unknown>;
  if (o.schema !== 1) fail(`unknown schema ${JSON.stringify(o.schema)} (this reader knows schema 1)`);
  for (const k of Object.keys(o)) if (!(C8_KEYS as readonly string[]).includes(k)) fail(`unknown key "${k}"`);
  for (const k of C8_KEYS) if (!(k in o)) fail(`missing key "${k}"`);
  if (!(C8_FAMILIES as readonly unknown[]).includes(o.family)) fail(`unknown family ${JSON.stringify(o.family)}`);
  if (o.family !== family) fail(`family "${String(o.family)}" is not its folder's ("${family}")`);
  if (!(C1_VIEWS as readonly unknown[]).includes(o.view)) fail(`unknown view ${JSON.stringify(o.view)}`);
  const views = FAMILY_VIEWS[family as (typeof C8_FAMILIES)[number]];
  if (views && !views.includes(o.view as string)) fail(`view "${String(o.view)}" is not in family ${family} (${views.join(', ')})`);
  if (typeof o.check !== 'string' || !CHECK_RE.test(o.check)) fail(`check ${JSON.stringify(o.check)} is neither check-1..check-11 nor a dotted test id`);
  if (name !== `${String(o.view)}.${String(o.check)}.json`) fail(`file name must be "${String(o.view)}.${String(o.check)}.json"`);
  if (!Array.isArray(o.sizes) || !o.sizes.length) fail('sizes must be a non-empty list of C15 ids');
  for (const s of o.sizes as unknown[]) if (!(C15_SIZES as readonly unknown[]).includes(s)) fail(`unknown size ${JSON.stringify(s)}`);
  if (new Set(o.sizes as unknown[]).size !== (o.sizes as unknown[]).length) fail('sizes lists a size twice');
  if (o.scheme !== null && o.scheme !== 'light' && o.scheme !== 'dark') fail(`scheme must be light, dark or null, not ${JSON.stringify(o.scheme)}`);
  if (typeof o.fix_story !== 'string' || !o.fix_story.trim()) fail('fix_story must name a story');
  if (typeof o.recorded !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.recorded)) fail('recorded must be a date, YYYY-MM-DD');
  if (typeof o.note !== 'string') fail('note must be a string');
  return o as unknown as KnownFailure;
}

/** Every C8 file of one family, keyed `<view>.<check>`. A missing folder is an empty family. */
export function readFamily(family: string, root = KNOWN_FAILURES_ROOT): Map<string, KnownFailure & { file: string }> {
  const dir = join(root, family);
  const out = new Map<string, KnownFailure & { file: string }>();
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name);
    if (!name.endsWith('.json')) throw new Error(`known-failure folder ${family}/ holds ${name}, which is not a .json file`);
    const kf = parseKnownFailure(readFileSync(file, 'utf8'), family, name);
    out.set(`${kf.view}.${kf.check}`, { ...kf, file });
  }
  return out;
}

export interface CheckRun {
  family: string;
  view: string;
  check: string;
  size: SizeId;
  /** The colour scheme the check ran in; null for one that does not depend on it. */
  scheme: Scheme | null;
}

export type Outcome = { status: 'held' } | { status: 'expected-failure'; file: string; message: string };

/** An assertion failure (node:assert), the only kind of error that counts as a check failing. */
export function isAssertionFailure(e: unknown): boolean {
  return e instanceof AssertionError || (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ERR_ASSERTION');
}

const sameRun = (a: Omit<CheckRun, 'family'>, b: Omit<CheckRun, 'family'>) =>
  a.view === b.view && a.check === b.check && a.size === b.size && a.scheme === b.scheme;

/**
 * Keeps the files of one family and applies the C8 rule to each check run. A test file declares the
 * runs it will make when it registers its tests (`plan`), so a file or a listed size that no planned
 * run covers is found whatever subset of the tests actually runs (`unplanned`).
 */
export class KnownFailures {
  readonly family: string;
  readonly root: string;
  readonly files: Map<string, KnownFailure & { file: string }>;
  readonly planned: Omit<CheckRun, 'family'>[] = [];

  constructor(family: string, root = KNOWN_FAILURES_ROOT) {
    this.family = family;
    this.root = root;
    this.files = readFamily(family, root);
  }

  /** Declares a run a test will make. Call it when the test is registered, not when it runs. */
  plan(run: Omit<CheckRun, 'family'>): void {
    if (!this.planned.some((p) => sameRun(p, run))) this.planned.push(run);
  }

  /** The file that expects this run to fail, or null. */
  expected(run: Omit<CheckRun, 'family'>): (KnownFailure & { file: string }) | null {
    const kf = this.files.get(`${run.view}.${run.check}`);
    if (!kf) return null;
    if (!kf.sizes.includes(run.size)) return null;
    if (kf.scheme !== null && kf.scheme !== run.scheme) return null;
    return kf;
  }

  /**
   * Runs `fn` under the C8 rule; `fn` asserts the check and throws an AssertionError when it fails.
   * Resolves when the outcome is allowed: the check held with no file, or it failed and a file expects
   * that. Rejects when the check held while a file expects a failure (naming the file to delete), or
   * failed with no file. Any error that is not an assertion failure is rethrown as it is.
   */
  async run(run: Omit<CheckRun, 'family'>, fn: () => unknown | Promise<unknown>): Promise<Outcome> {
    if (!this.planned.some((p) => sameRun(p, run))) throw new Error(`check run ${JSON.stringify(run)} was not planned; call plan() when registering its test`);
    const kf = this.expected(run);
    const key = `${run.view}.${run.check}`;
    let err: unknown = null;
    try {
      await fn();
    } catch (e) {
      if (!isAssertionFailure(e)) throw e;
      err = e;
    }
    const where = `${run.view} ${run.check} at ${run.size}${run.scheme ? ` (${run.scheme})` : ''}`;
    if (kf && err === null) {
      const rel = relative(process.cwd(), kf.file) || kf.file;
      throw new Error(
        `${where} holds, but ${rel} says it fails there. Delete ${rel}` +
        (kf.sizes.length > 1 || kf.scheme === null ? ', or take this size (or scheme) out of it if the check still fails elsewhere' : '') + '.',
      );
    }
    if (!kf && err !== null) {
      const other = this.files.get(key);
      const why = other
        ? `${this.family}/${key}.json does not list ${run.size}${other.scheme ? ` in ${other.scheme}` : ''}`
        : `no known-failure file ${this.family}/${key}.json expects it`;
      throw new Error(`${where} fails, and ${why}:\n${(err as Error).message}`, { cause: err });
    }
    if (kf) return { status: 'expected-failure', file: kf.file, message: (err as Error).message };
    return { status: 'held' };
  }

  /**
   * The files of `views` with a listed size (or scheme) that no planned run covers. Judged against the
   * plan, not against what ran, so a filtered run (--test-name-pattern) still finds a stale file.
   */
  unplanned(views: readonly string[]): string[] {
    const out: string[] = [];
    for (const kf of this.files.values()) {
      if (!views.includes(kf.view)) continue;
      for (const size of kf.sizes) {
        const hit = this.planned.some((p) => p.view === kf.view && p.check === kf.check && p.size === size && (kf.scheme === null || p.scheme === kf.scheme));
        if (!hit) out.push(`${relative(process.cwd(), kf.file) || kf.file} lists ${size}${kf.scheme ? ` (${kf.scheme})` : ''}, where no check of ${kf.view} ${kf.check} is planned`);
      }
    }
    return out;
  }
}
