// `ariadne check <run-dir|set-dir|set-id>` (story check-stored-rules): reads what a crawl stores
// (graph.json, and measures.json when `ariadne digest` has run) and writes findings.json (contract Q1)
// into each member's run folder by an atomic rename. No browser, no network, no model call, no lock:
// like `measure` and `features`, it only reads files and writes one derived sibling file. Every member
// is checked before anything is written, so a refusal (a folder with no graph.json, another schema, a
// finding that carries a secret) writes nothing at all.
//
// `ariadne check --triage` (story triage-and-judge): computes the deterministic judge triage list
// (contract Q4: <--out>/triage.json) from stored findings.json (crawl form) or a C5 capture index and
// C8 known-failure files (capture-index form), using scenarios/ui-quality/triage.yaml only (no r/min/seed
// flags or env overrides). Rules and format: docs/quality.md.
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError } from '../config.ts';
import { crawlSetRefFor } from '../measure/index.ts';
import type { Graph } from '../model.ts';
import { PathEscapeError, writePrivateAtomic } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { readCrawlSetManifest } from '../read/sets.ts';
import { NotFoundError, resolveIn } from '../read/validate.ts';
import { buildFindingsFile, FINDINGS_FILE, FindingsRefused, findingsJson, signInAddress, type FindingsFile } from './findings.ts';
import { measureFacts, measuresFromJson, RULES_VERSION, runRules } from './rules.ts';
import {
  readOverlaysTriageOptions,
  triageCaptureIndex,
  triageCrawl,
  TriageError,
  TriageSecError,
  writeTriageFile,
  type TriageCaptureIndexFile,
  type TriageCrawlFile,
} from './triage.ts';

export const CHECK_USAGE =
  `  ariadne check <run-dir|set-dir|set-id>
                (findings.json per member run from graph.json and measures.json: page overflow, target size,
                 chrome share, names, landmarks, navigation drift, overlap and edge flags; docs/quality.md.
                 Reads stored files only: no browser, no network)
  ariadne check --triage <run-dir|set-dir|set-id>... --out <dir> [--overlay <yaml>[,<yaml>...]]
  ariadne check --triage --capture-index <index.json> --out <dir> [--checks <dir>] [--earlier <file>]
                (triage.json (contract Q4) from stored findings.json or a capture index using
                 scenarios/ui-quality/triage.yaml only; no r/min/seed flags, no browser, no network)`;

/** A run folder that cannot be checked. Nothing is written. */
export class CheckError extends Error {}

export interface CheckedRun {
  runDir: string;
  file: FindingsFile;
  text: string;
  states: number;
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readJson(path: string, what: string): unknown {
  try {
    return JSON.parse(readFileSync(path).toString('utf8'));
  } catch (e) {
    throw new CheckError(`${what} in ${path} cannot be read: ${(e as Error).message}`);
  }
}

/** Checks one run folder in memory: the findings file and its text. Throws CheckError or FindingsRefused. */
export function checkRunDir(runDir: string): CheckedRun {
  if (!isDir(runDir)) throw new CheckError(`${runDir} is not a run folder`);
  const graphFile = join(runDir, 'graph.json');
  if (!existsSync(graphFile)) throw new CheckError(`no graph.json in ${runDir}`);
  let graph: Graph;
  try {
    graph = parseGraphJson(readFileSync(graphFile).toString('utf8'));
  } catch (e) {
    throw new CheckError(`${graphFile}: ${(e as Error).message}`);
  }
  const vp = graph.snapshot?.viewport;
  const sized = (n: unknown): boolean => typeof n === 'number' && Number.isFinite(n) && n > 0;
  if (!Array.isArray(graph.states) || !Array.isArray(graph.edges) || !vp || !sized(vp.width) || !sized(vp.height)) {
    throw new CheckError(`${graphFile}: not a complete graph (states, edges and a viewport size are required)`);
  }
  const measuresFile = join(runDir, 'measures.json');
  let measures = null;
  if (existsSync(measuresFile)) {
    try {
      measures = measuresFromJson(readJson(measuresFile, 'measures.json'), graph);
    } catch (e) {
      if (e instanceof CheckError) throw e;
      throw new CheckError(`${measuresFile}: ${(e as Error).message}`);
    }
  }
  const out = runRules(graph, measureFacts(graph, measures));
  const file = buildFindingsFile(graph, out, RULES_VERSION);
  return { runDir, file, text: findingsJson(file, signInAddress(graph)), states: graph.states.length };
}

/** One summary line: states, findings by class, undecided by fact, exclusions, where the file went. */
export function summaryLine(r: CheckedRun): string {
  const f = r.file;
  const by = (c: string): number => f.findings.filter((x) => x.class === c).length;
  const undecided = Object.entries(f.undecided).flatMap(([check, facts]) => Object.entries(facts).map(([fact, n]) => `${check}/${fact} ${n}`));
  return `${f.run} (${f.member.name} ${f.member.width}x${f.member.height}): ${r.states} states; `
    + `findings: decisive ${by('decisive')}, judge-confirms ${by('judge-confirms')}; `
    + `undecided: ${undecided.length ? undecided.join(', ') : 'none'}; excluded ${f.excluded.length}; ${join(r.runDir, FINDINGS_FILE)}`;
}

function crawlTriageSummaryLines(file: TriageCrawlFile, outPath: string): string[] {
  return file.members.map((m) => {
    const tiles = m.judged.reduce((s, j) => s + j.tiles.length, 0);
    return `${m.run} (${m.member.name} ${m.member.width}x${m.member.height}): `
      + `judged ${m.judged.length} states / ${tiles} tiles, not_judged ${m.not_judged.length}; ${outPath}`;
  });
}

function captureIndexTriageSummaryLines(file: TriageCaptureIndexFile, outPath: string): string[] {
  return file.members.map((m) =>
    `${m.member.name} (${m.member.width}x${m.member.height}): judged ${m.judged.length} images, not_judged ${m.not_judged.length}; ${outPath}`);
}

/**
 * The run folders `arg` names: a run folder, or the members of a crawl set (a set directory or a set id
 * under the runs root). A member with no snapshot yet, outside the runs root, behind a symlink or with
 * no graph.json yet is skipped with a reason.
 */
export function membersOf(arg: string): { runDirs: string[]; skipped: string[]; setId: string | null } {
  const ref = crawlSetRefFor(arg);
  if (ref === null) return { runDirs: [arg], skipped: [], setId: null };
  const manifest = readCrawlSetManifest(ref.root, ref.setId);
  const runDirs: string[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const m of manifest.members) {
    if (m.snapshotId === null) {
      skipped.push(`${m.viewportName}: not crawled`);
      continue;
    }
    if (seen.has(m.snapshotId)) {
      skipped.push(`${m.viewportName}: snapshot ${m.snapshotId} is already listed for another viewport`);
      continue;
    }
    seen.add(m.snapshotId);
    let runDir: string;
    try {
      runDir = resolveIn(ref.root, m.snapshotId);
    } catch (e) {
      if (!(e instanceof PathEscapeError)) throw e;
      skipped.push(`${m.viewportName}: snapshot ${m.snapshotId} resolves outside the runs root`);
      continue;
    }
    if (lstatSync(runDir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      skipped.push(`${m.viewportName}: snapshot ${m.snapshotId}: its run directory is a symlink`);
      continue;
    }
    const graphStat = lstatSync(join(runDir, 'graph.json'), { throwIfNoEntry: false });
    if (!graphStat) {
      skipped.push(`${m.viewportName}: no graph.json yet (${m.status})`);
      continue;
    }
    if (graphStat.isSymbolicLink()) {
      skipped.push(`${m.viewportName}: snapshot ${m.snapshotId}: graph.json is a symlink`);
      continue;
    }
    runDirs.push(runDir);
  }
  return { runDirs, skipped, setId: ref.setId };
}

/** Exit codes: 0 every member written; 1 nothing written (a member cannot be checked, or a finding/triage was refused); 2 usage. */
export function checkCommand(rest: string[]): number {
  let values: {
    triage?: boolean;
    out?: string;
    overlay?: string[];
    'capture-index'?: string;
    'checks'?: string;
    earlier?: string;
  };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        triage: { type: 'boolean' },
        out: { type: 'string' },
        overlay: { type: 'string', multiple: true },
        'capture-index': { type: 'string' },
        'checks': { type: 'string' },
        earlier: { type: 'string' },
      },
    }));
  } catch (e) {
    console.error(`${(e as Error).message}\nUsage:\n${CHECK_USAGE}`);
    return 2;
  }

  if (values.triage) {
    const outDir = values.out;
    if (!outDir) {
      console.error(`--triage requires --out <dir>\nUsage:\n${CHECK_USAGE}`);
      return 2;
    }
    const captureIndex = values['capture-index'];
    if (captureIndex) {
      if (positionals.length !== 0 || values.overlay) {
        console.error(`--capture-index takes no run folder arguments or --overlay\nUsage:\n${CHECK_USAGE}`);
        return 2;
      }
      try {
        const res = triageCaptureIndex({
          indexFile: captureIndex,
          knownFailuresDir: values['checks'],
          earlierFile: values.earlier,
        });
        // The folders read, as they are read (join and resolve collapse `..`) and as the file system opens the index.
        const inputs = [dirname(resolve(captureIndex)), dirname(realpathSync.native(captureIndex)), ...(values['checks'] ? [resolve(values['checks'])] : [])];
        const written = writeTriageFile(outDir, res.text, { inputs });
        for (const line of captureIndexTriageSummaryLines(res.file, written)) console.log(line);
        return 0;
      } catch (e) {
        if (e instanceof TriageError || e instanceof TriageSecError || e instanceof ConfigError || e instanceof NotFoundError) {
          console.error(`triage refused: ${e.message}`);
          return 1;
        }
        throw e;
      }
    }
    if (positionals.length < 1 || values['checks'] || values.earlier) {
      console.error(`Usage:\n${CHECK_USAGE}`);
      return 2;
    }
    try {
      const runDirs: string[] = [];
      for (const arg of positionals) {
        const { runDirs: dirs, skipped, setId } = membersOf(arg);
        for (const s of skipped) console.error(`skipped ${s}`);
        if (dirs.length === 0) throw new CheckError(`no member of crawl set ${setId} has a graph.json yet`);
        runDirs.push(...dirs);
      }
      const overlayOpts = values.overlay ? readOverlaysTriageOptions(values.overlay.flatMap((v) => v.split(','))) : {};
      const res = triageCrawl(runDirs, overlayOpts);
      const written = writeTriageFile(outDir, res.text, { inputs: runDirs.map((d) => resolve(d)) });
      for (const line of crawlTriageSummaryLines(res.file, written)) console.log(line);
      return 0;
    } catch (e) {
      if (
        e instanceof CheckError ||
        e instanceof TriageError ||
        e instanceof TriageSecError ||
        e instanceof FindingsRefused ||
        e instanceof ConfigError ||
        e instanceof NotFoundError
      ) {
        console.error(`triage refused: ${e.message}`);
        return 1;
      }
      throw e;
    }
  }

  if (values.out || values.overlay || values['capture-index'] || values['checks'] || values.earlier) {
    console.error(`--out, --overlay, --capture-index, --checks and --earlier require --triage\nUsage:\n${CHECK_USAGE}`);
    return 2;
  }
  if (positionals.length !== 1) {
    console.error(`Usage:\n${CHECK_USAGE}`);
    return 2;
  }
  let checked: CheckedRun[];
  try {
    const { runDirs, skipped, setId } = membersOf(positionals[0]);
    for (const s of skipped) console.error(`skipped ${s}`);
    if (runDirs.length === 0) throw new CheckError(`no member of crawl set ${setId} has a graph.json yet`);
    checked = runDirs.map(checkRunDir);
  } catch (e) {
    if (e instanceof CheckError || e instanceof FindingsRefused || e instanceof ConfigError || e instanceof NotFoundError) {
      console.error(`check refused: ${e.message}`);
      return 1;
    }
    throw e;
  }
  for (const r of checked) writePrivateAtomic(join(r.runDir, FINDINGS_FILE), r.text);
  for (const r of checked) console.log(summaryLine(r));
  return 0;
}
