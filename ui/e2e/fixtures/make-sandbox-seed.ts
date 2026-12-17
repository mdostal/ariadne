// Builds the data of the UI sandbox's seed (story sandbox-seed-freeze; contract C16) into one seed folder:
//
//   node --import tsx ui/e2e/fixtures/make-sandbox-seed.ts <seedDir>      (from the repo root)
//
// scripts/ui-sandbox.sh `seed` runs it in a fresh workspace with exactly these three variables, and it refuses
// (exit 2, before it writes anything or starts a crawl) unless they are so:
//   ARIADNE_HOME=<seedDir>/home   ARIADNE_RUNS=<seedDir>/runs   ARIADNE_LOCK=<seedDir>/crawl.lock
// so the crawls below take a lock file of their own inside the seed folder (never the machine-wide
// /pantheon/shared/ariadne/home/crawl.lock) and never touch the real home. <seedDir>/home and <seedDir>/runs must
// exist and be empty.
//
// What it runs, in order, each as a child process (`node --import tsx <file> ...`, cwd the repo root, this
// process's environment), each printing its summary as its last line of stdout:
//    1. make-runs.ts <runs>                         crawls the fixture app (maxStates 5): set A, set B, xss
//    2. make-table-set.ts <runs>
//    3. make-compare-set.ts <runs> <source>         <source>: set A's desktop member, from make-runs' summary
//    4. make-features-set.ts <runs>
//    5. make-flows-set.ts <runs> <home> <source>
//    6. make-graph-color-set.ts <runs>
//    7. make-overview-set.ts <runs> <home>/curves
//    8. make-suggestions-set.ts <runs>
//    9. make-tree-snapshot.ts <runs>
//   10. make-worst-case-set.ts <runs> <home> <source>   its summary's pageStates become sets.worst-case
// then, in this process, the larger crawl: the fixture app (test/fixtures/server.ts, 127.0.0.1 only) as one
// crawl set of target SEED_CRAWL_TARGET at desktop, tablet and mobile with SEED_CRAWL_BUDGET (printed), and
// measureSet over it. The existing fixtures hold 3 to 5 states per member; this crawl holds the recorded number.
//
// Afterwards every runs/sets/*/set.json whose member runDir is an absolute path under <runs> is rewritten with
// the snapshot id instead (run directories resolve by snapshot id, src/crawl/crawl-set.ts), so no set.json of
// an instance names a folder outside it ([SEC MIN-2]). Nothing else is changed after a generator wrote it.
//
// Prints progress on stderr and, as its last line of stdout, one JSON summary:
//   { "sets": { "worst-case": { <key>: { params, clock } }, "default": { ... } },
//     "crawl": { target, setId, budget, status, members: { <viewport>: { snapshotId, states } }, minStates,
//                wall_s, load_avg_start, load_avg_end },
//     "generators": [{ name, wall_s }] }
// The script writes `sets` into seed-index.json (with schema 1 and seed_id) and the rest into seed-build.json.
// `default` holds the page states the nine generators and the larger crawl provide, including viewer-graph,
// viewer-table and guide-card (the larger crawl's desktop snapshot). Every entry is clock static.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildConfig } from "../../../src/config.ts";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import { runCrawlSet } from "../../../src/crawl/crawl-set.ts";
import { measureSet } from "../../../src/measure/index.ts";
import type { Graph } from "../../../src/model.ts";
import { startFixture } from "../../../test/fixtures/server.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** The larger crawl's target name (its set and snapshot ids start with it). */
export const SEED_CRAWL_TARGET = "seedapp";
/**
 * The larger crawl's budget. maxStates 30 is the budget at which the crawler tests' crawls of the v1 fixture
 * app end `complete` (test/fixtures/README.md), so the crawl stops when the app is exhausted, not at a cap;
 * make-runs.ts stops at 5. timeLimitSec is doubled from those tests' 300 for a loaded host.
 */
export const SEED_CRAWL_BUDGET = { maxStates: 30, maxDepth: 4, timeLimitSec: 600, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 };
/** As make-runs.ts: a local fixture, no load wait. */
export const SEED_CRAWL_POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
/** Each generator child's time limit. */
const CHILD_TIMEOUT_MS = 1_800_000;

export type Params = Partial<Record<"snapshotId" | "setId" | "stateId" | "flowId" | "target" | "id", string>>;
export interface IndexEntry { params: Params; clock: "static" | "restamped" }

function fail(msg: string, code = 1): never {
  process.stderr.write(`make-sandbox-seed: ${msg}\n`);
  process.exit(code);
}
const note = (msg: string): void => void process.stderr.write(`make-sandbox-seed: ${msg}\n`);
const load = (): number[] => loadavg().map((n) => Math.round(n * 100) / 100);

/** The three variables must name the seed folder's own lock, home and runs, and both folders must be empty. */
export function checkEnvironment(seedDir: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  const want = { ARIADNE_HOME: join(seedDir, "home"), ARIADNE_RUNS: join(seedDir, "runs"), ARIADNE_LOCK: join(seedDir, "crawl.lock") };
  for (const [k, v] of Object.entries(want)) {
    const got = env[k];
    if (!got || resolve(got) !== v) problems.push(`${k} is ${got ?? "unset"}, not ${v}`);
  }
  for (const sub of ["home", "runs"]) {
    const p = join(seedDir, sub);
    if (!existsSync(p) || !lstatSync(p).isDirectory()) problems.push(`${p} is not a folder`);
    else if (readdirSync(p).length > 0) problems.push(`${p} is not empty`);
  }
  if (existsSync(want.ARIADNE_LOCK)) problems.push(`${want.ARIADNE_LOCK} exists`);
  return problems;
}

/** Runs one generator as a child and returns its parsed last line of stdout. */
function generator(name: string, args: string[], log: { name: string; wall_s: number }[]): unknown {
  const t0 = Date.now();
  note(`running ${name} ${args.join(" ")}`);
  const r = spawnSync(process.execPath, ["--import", "tsx", `ui/e2e/fixtures/${name}`, ...args], {
    cwd: REPO, env: process.env, encoding: "utf8", timeout: CHILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) fail(`${name} failed (exit ${r.status ?? r.signal ?? r.error?.message}):\n${r.stderr}`);
  const last = r.stdout.trim().split("\n").pop() ?? "";
  let out: unknown;
  try {
    out = JSON.parse(last);
  } catch {
    fail(`${name} printed no JSON summary as its last line: ${last.slice(0, 200)}`);
  }
  const wall = Math.round((Date.now() - t0) / 100) / 10;
  log.push({ name, wall_s: wall });
  note(`${name} done in ${wall} s`);
  return out;
}

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
const graphOf = (runs: string, id: string): Graph => readJson<Graph>(join(runs, id, "graph.json"));
const startStateOf = (g: Graph): string => (g.states.find((s) => s.parent === null) ?? g.states[0]).id;

/** A flow id the member's scores.json resolved (status 'resolved'), else its first flow. */
function flowOf(runs: string, snapshotId: string): string {
  const scores = readJson<{ flows?: Record<string, { status?: string }> }>(join(runs, snapshotId, "scores.json"));
  const ids = Object.keys(scores.flows ?? {});
  const id = ids.find((k) => scores.flows?.[k]?.status === "resolved") ?? ids[0];
  if (!id) fail(`${snapshotId}/scores.json has no flow`);
  return id;
}

/** Rewrites each set.json member runDir that is an absolute path under `runs` to its snapshot id. */
export function relativeRunDirs(runs: string): string[] {
  const changed: string[] = [];
  const setsDir = join(runs, "sets");
  if (!existsSync(setsDir)) return changed;
  for (const id of readdirSync(setsDir).sort()) {
    const file = join(setsDir, id, "set.json");
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    const m = JSON.parse(text) as CrawlSetManifest;
    let touched = false;
    for (const member of m.members) {
      if (typeof member.runDir !== "string" || !isAbsolute(member.runDir)) continue;
      const rel = relative(runs, member.runDir);
      if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || rel !== member.snapshotId) {
        fail(`${file}: member ${member.viewportName} runDir ${member.runDir} is not <runs>/<its snapshot id>`);
      }
      member.runDir = rel;
      touched = true;
    }
    if (touched) {
      writeFileSync(file, JSON.stringify(m, null, 2) + (text.endsWith("\n") ? "\n" : ""), { mode: 0o600 });
      changed.push(`sets/${id}/set.json`);
    }
  }
  return changed;
}

interface RunsOut { fixture: { id: string }; setA: { id: string; members: Record<string, string> }; setB: { id: string } }
interface SetOut { setId: string; members: Record<string, string> }

export async function makeSandboxSeed(seedDir: string): Promise<unknown> {
  const seed = resolve(seedDir);
  const problems = checkEnvironment(seed);
  if (problems.length > 0) fail(`refused: ${problems.join("; ")}`, 2);
  const runs = join(seed, "runs");
  const home = join(seed, "home");
  note(`ARIADNE_LOCK=${process.env.ARIADNE_LOCK} ARIADNE_HOME=${process.env.ARIADNE_HOME} ARIADNE_RUNS=${process.env.ARIADNE_RUNS}`);
  const gens: { name: string; wall_s: number }[] = [];

  const r = generator("make-runs.ts", [runs], gens) as RunsOut;
  const source = r.fixture.id;
  generator("make-table-set.ts", [runs], gens);
  const cmp = generator("make-compare-set.ts", [runs, source], gens) as SetOut;
  const feat = generator("make-features-set.ts", [runs], gens) as SetOut;
  const flw = generator("make-flows-set.ts", [runs, home, source], gens) as SetOut;
  generator("make-graph-color-set.ts", [runs], gens);
  const ovw = generator("make-overview-set.ts", [runs, join(home, "curves")], gens) as SetOut;
  const sugg = generator("make-suggestions-set.ts", [runs], gens) as { setId: string; emptySetId: string };
  generator("make-tree-snapshot.ts", [runs], gens);
  const wc = generator("make-worst-case-set.ts", [runs, home, source], gens) as { seed: string; pageStates: Record<string, IndexEntry> };
  if (wc.seed !== "worst-case" || typeof wc.pageStates !== "object") fail("make-worst-case-set.ts printed no pageStates for worst-case");

  // The larger crawl, in process, as make-runs.ts crawls set A.
  note(`crawl budget ${JSON.stringify(SEED_CRAWL_BUDGET)} (target ${SEED_CRAWL_TARGET}, desktop, tablet, mobile)`);
  const load0 = load();
  const t0 = Date.now();
  const fx = await startFixture();
  let crawlSet: CrawlSetManifest;
  try {
    const config = buildConfig({ target: SEED_CRAWL_TARGET, startUrl: fx.url, budget: SEED_CRAWL_BUDGET, politeness: SEED_CRAWL_POLITENESS, outDir: runs });
    crawlSet = await runCrawlSet({
      config, mode: "bounded", flowsFirst: false, resumeSetId: null, sessionLimitSec: null, totals: { states: null, timeSec: null }, log: () => {},
      viewports: ["desktop", "tablet", "mobile"], member: null,
    });
  } finally {
    await fx.close();
  }
  if (crawlSet.status !== "complete") fail(`the larger crawl ended ${crawlSet.status}`);
  measureSet({ root: runs, setId: crawlSet.id });
  const wall = Math.round((Date.now() - t0) / 100) / 10;
  const load1 = load();
  const members: Record<string, { snapshotId: string; states: number }> = {};
  for (const m of crawlSet.members) {
    if (!m.snapshotId) fail(`the larger crawl's ${m.viewportName} member has no snapshot`);
    members[m.viewportName] = { snapshotId: m.snapshotId, states: graphOf(runs, m.snapshotId).states.length };
  }
  const minStates = Math.min(...Object.values(members).map((m) => m.states));
  note(`crawled ${crawlSet.id} in ${wall} s (load ${load0.join(" ")} -> ${load1.join(" ")}): ${Object.entries(members).map(([k, v]) => `${k} ${v.states}`).join(", ")} states`);

  const rewritten = relativeRunDirs(runs);
  note(`set.json runDir made relative in ${rewritten.length} sets`);

  const desk = members.desktop.snapshotId;
  const cmpDesk = cmp.members.desktop;
  const st = (params: Params): IndexEntry => ({ params, clock: "static" });
  const def: Record<string, IndexEntry> = {
    "home.loaded": st({}),
    "progress.loaded": st({}),
    "not-found.loaded": st({}),
    "set.loaded": st({ setId: crawlSet.id }),
    "set.stale": st({ setId: r.setA.id }),
    "set.not-measured": st({ setId: r.setB.id }),
    "states-table.loaded": st({ snapshotId: desk }),
    "states-table.stale": st({ snapshotId: r.setA.members.tablet }),
    "state-detail.loaded": st({ snapshotId: desk, stateId: startStateOf(graphOf(runs, desk)) }),
    "app-graph.loaded": st({ snapshotId: desk }),
    "app-overview.loaded": st({ snapshotId: ovw.members.desktop }),
    "features.loaded": st({ setId: feat.setId }),
    "flows-table.loaded": st({ setId: flw.setId }),
    "flow-detail.loaded": st({ setId: flw.setId, flowId: flowOf(runs, flw.members.desktop) }),
    "suggestions.loaded": st({ setId: sugg.setId }),
    "suggestions.empty": st({ setId: sugg.emptySetId }),
    "viewport-compare.loaded": st({ setId: cmp.setId, snapshotId: cmpDesk, stateId: startStateOf(graphOf(runs, cmpDesk)) }),
    "viewer-graph.loaded": st({ snapshotId: desk }),
    "viewer-table.loaded": st({ snapshotId: desk }),
    "guide-card.loaded": st({ snapshotId: desk }),
  };
  return {
    sets: { "worst-case": wc.pageStates, default: def },
    crawl: {
      target: SEED_CRAWL_TARGET, setId: crawlSet.id, budget: SEED_CRAWL_BUDGET, status: crawlSet.status, members, minStates,
      wall_s: wall, load_avg_start: load0, load_avg_end: load1,
    },
    generators: gens,
  };
}

// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-sandbox-seed\.ts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !isAbsolute(args[0])) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-sandbox-seed.ts <absolute seedDir>");
    process.exit(2);
  }
  makeSandboxSeed(args[0]).then(
    (summary) => console.log(JSON.stringify(summary)),
    (e: unknown) => fail(e instanceof Error ? (e.stack ?? e.message) : String(e)),
  );
}
