// `ariadne diff` (PANT-1392): the release diff of two snapshots, or of each new snapshot against the
// last earlier one of the same target, role and viewport (`--previous`). Reads graph.json and
// contrast.json, scores both sides with the same digest config (so a weight change can never pass for
// a release change), and writes diff.json plus a markdown report. Takes no lock, starts no browser.
// docs/diff.md.
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, validate, type CrawlConfig } from '../config.ts';
import { readContrast } from '../contrast.ts';
import { isSetId } from '../crawl/crawl-set-types.ts';
import { measure } from '../digest.ts';
import { comparePixels, pixelTargets } from '../diff-pixels.ts';
import { diffHeadline, diffIsNotable, diffMarkdown, diffSnapshots, looksDifferent, type DiffSide, type GraphDiff } from '../diff.ts';
import type { Graph } from '../model.ts';
import { runsRoot } from '../paths.ts';
import { readCrawlSetManifest } from '../read/sets.ts';
import { readGraphJson, writeFileAtomic } from '../store.ts';
import { graphPaths } from './run-paths.ts';

export const DIFF_USAGE =
  `  ariadne diff --config <file> <old runDir|graph.json> <new runDir|graph.json> [--out <diff.json>] [--md <diff.md>] [--title T] [--fail-on-notable] [--no-pixels]
  ariadne diff --config <file> --previous <new runDir|set dir|set id>... [--runs <dir>] [--md <diff.md>] [--title T] [--fail-on-notable] [--no-pixels]
                (release diff: screens added/removed, complexity up/down, main flows longer/shorter, new contrast
                 failures: docs/diff.md; --previous pairs each new snapshot with the last earlier one of its
                 target, role and viewport; diff.json lands next to each new graph.json; exit 3 when notable
                 with --fail-on-notable; "Looks different" compares the runs' own screenshots, report only)`;

interface Run {
  graph: Graph;
  runDir: string;
}

function loadRun(p: string): Run {
  const [graphFile, runDir] = graphPaths(p);
  return { graph: readGraphJson(graphFile), runDir };
}

/** A side of the diff: the graph, its contrast report when present, and the digest under the one config. */
function side(run: Run, cfg: CrawlConfig): DiffSide {
  const file = join(run.runDir, 'contrast.json');
  const contrast = existsSync(file) ? readContrast(file) : null;
  return { graph: run.graph, contrast, measures: measure(run.graph, cfg.measure, contrast, cfg.safety.allowedOrigins) };
}

/** Each argument as run directories: a crawl set (its directory or id) expands to its crawled members. */
export function expandRuns(args: string[], root: string): string[] {
  return args.flatMap((a) => {
    const name = basename(resolve(a));
    const isSetDir = existsSync(join(a, 'set.json'));
    if (!isSetDir && !(isSetId(a) && !existsSync(a))) return [a];
    const setRoot = isSetDir ? dirname(dirname(resolve(a))) : root;
    const m = readCrawlSetManifest(setRoot, isSetDir ? name : a);
    return m.members
      .filter((x) => x.snapshotId !== null && x.status !== 'pending' && x.status !== 'running')
      .map((x) => (x.runDir && existsSync(x.runDir) ? x.runDir : join(setRoot, x.snapshotId!)));
  });
}

/**
 * The last snapshot before `g` of the same target, role and viewport under `root`: run directories
 * are named `${target}-${role}-${viewport}-${UTC stamp}` (src/crawler.ts), so the prefix finds the
 * candidates and the stamp orders them. One still running, or whose graph says otherwise, is skipped.
 */
export function previousRun(g: Graph, root: string): string | null {
  const s = g.snapshot;
  const prefix = `${s.target}-${s.role}-${s.viewport.name}-`;
  const stampRe = /^\d{8}T\d{6}Z$/;
  const names = readdirSync(root)
    .filter((n) => n.startsWith(prefix) && stampRe.test(n.slice(prefix.length)) && n < s.id)
    .sort()
    .reverse();
  for (const n of names) {
    const dir = join(root, n);
    const file = join(dir, 'graph.json');
    if (!existsSync(file) || !statSync(dir).isDirectory()) continue;
    try {
      const o = readGraphJson(file).snapshot;
      if (o.status !== 'running' && o.target === s.target && o.role === s.role && o.viewport.name === s.viewport.name) return dir;
    } catch {
      // A graph of another schema version, or unreadable: not a baseline.
    }
  }
  return null;
}

/** Exit codes: 0 written; 2 usage; 3 notable with --fail-on-notable; 4 --previous found no earlier snapshot for a member. */
export async function diffCommand(rest: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      previous: { type: 'boolean', default: false },
      runs: { type: 'string' },
      out: { type: 'string' },
      md: { type: 'string' },
      title: { type: 'string' },
      'fail-on-notable': { type: 'boolean', default: false },
      'no-pixels': { type: 'boolean', default: false },
    },
  });
  const pairsWanted = values.previous ? positionals.length >= 1 : positionals.length === 2;
  if (!values.config || !pairsWanted || (values.previous && values.out)) {
    console.error(`Usage:\n${DIFF_USAGE}`);
    return 2;
  }
  const cfg = validate(loadConfig(values.config));
  const root = resolve(values.runs ?? runsRoot(cfg.outDir));

  const pairs: [Run, Run][] = [];
  let missing = 0;
  if (values.previous) {
    for (const p of expandRuns(positionals, root)) {
      const next = loadRun(p);
      const prev = previousRun(next.graph, existsSync(root) ? root : dirname(next.runDir));
      if (!prev) {
        console.error(`no earlier snapshot of ${next.graph.snapshot.target} ${next.graph.snapshot.role} ${next.graph.snapshot.viewport.name} under ${root}: ${next.graph.snapshot.id} is the baseline`);
        missing++;
        continue;
      }
      pairs.push([loadRun(prev), next]);
    }
  } else {
    pairs.push([loadRun(positionals[0]), loadRun(positionals[1])]);
  }

  const diffs: GraphDiff[] = [];
  for (const [a, b] of pairs) {
    const d = diffSnapshots(side(a, cfg), side(b, cfg), cfg.diff);
    const px = cfg.diff.pixels;
    if (px.enabled && !values['no-pixels']) {
      const changed = [...d.complexityUp, ...d.complexityDown].map((c) => c.id);
      d.pixels = await comparePixels(a, b, pixelTargets(a.graph, b.graph, px.scope, changed), px);
      const n = looksDifferent(d).length;
      if (n) console.error(`${d.viewport}: ${n} screen(s) look different (${join(b.runDir, 'pixel-diff')})`);
    }
    const out = values.out ?? join(b.runDir, 'diff.json');
    writeFileAtomic(out, JSON.stringify(d, null, 2));
    console.error(`${d.viewport}: ${diffHeadline(d)} (${out})`);
    diffs.push(d);
  }
  const title = values.title ?? null;
  const text = diffs.map((d) => diffMarkdown(d, title ? `${title}: ${d.viewport}` : undefined)).join('\n');
  if (values.md) {
    mkdirSync(dirname(values.md), { recursive: true });
    writeFileSync(values.md, text);
  } else process.stdout.write(text);
  if (values['fail-on-notable'] && diffs.some(diffIsNotable)) return 3;
  return missing > 0 ? 4 : 0;
}
