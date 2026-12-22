// Budget spec of perf-read-caches (t-048): C11 row `read-warm-bytes-hashed` (scripts/perf/budgets.json).
//
// Method (the one perf-baseline-budgets used for the row, as scripts/perf/bench-read.ts does): the
// count is taken in process through the read library, not over HTTP. A child process (node --import
// tsx; Playwright compiles this file to CommonJS and the read library is ES modules) opens the
// instance's own runs root and home, both taken from the C6 state file, picks one crawl-set member
// (one with `at_states` states when the row names a size), and makes the reads one states-table
// request makes, loadScores and then leafQuantiles for the member's class, twice with unchanged files.
// The bytes hashed by the second (warm) read come from src/read/scores.ts hashCounter.
//
// Asserted: every budgets.json row that names this file in `asserted_in` and has a value or a
// reference (comparator applied as written). A row whose value is null is reported, not asserted.
// Reported, never asserted: wall time and process.cpuUsage() of each read, the server's CPU time for
// one warm states-table page (/proc/<pid>/stat of the instance's UI server), and the load average.
// Runs in the `perf` project of ui/playwright.sandbox.config.ts against a `perf` instance.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { readSandboxState } from "../sandbox-state";

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const SPEC = "ui/e2e/perf/read-cache-budget.spec.ts";
const VIEW = "states-table";

interface BudgetRow {
  id: string; metric: string; view: string; comparator: "<=" | "<" | ">=" | ">" | "=="; value?: number | null;
  reference?: string | null; factor?: number; seed: string; at_states: number | null; asserted_in: string | null;
}
const ROW_KEYS = new Set(["id", "metric", "view", "comparator", "value", "reference", "factor", "seed", "at_states", "asserted_in"]);

/** scripts/perf/budgets.json (C11): schema 1, one row shape; an unknown schema or key is refused. */
function readBudgets(): BudgetRow[] {
  const doc = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "scripts", "perf", "budgets.json"), "utf8")) as { schema?: unknown; budgets?: unknown };
  if (doc.schema !== 1) throw new Error(`budgets.json: schema ${String(doc.schema)}, not 1`);
  for (const k of Object.keys(doc)) if (k !== "schema" && k !== "budgets") throw new Error(`budgets.json: unknown key ${k}`);
  if (!Array.isArray(doc.budgets)) throw new Error("budgets.json: budgets is not a list");
  for (const row of doc.budgets as Record<string, unknown>[]) {
    for (const k of Object.keys(row)) if (!ROW_KEYS.has(k)) throw new Error(`budgets.json: row ${String(row.id)} has unknown key ${k}`);
  }
  return doc.budgets as BudgetRow[];
}

function holds(actual: number, comparator: BudgetRow["comparator"], limit: number): boolean {
  switch (comparator) {
    case "<=": return actual <= limit;
    case "<": return actual < limit;
    case ">=": return actual >= limit;
    case ">": return actual > limit;
    case "==": return actual === limit;
  }
}

interface ReadRun { bytesHashed: number; filesHashed: number; wallMs: number; cpuUserUs: number; cpuSystemUs: number }
interface Measured {
  setId: string; snapshotId: string; states: number; viewportClass: string; scoresBytes: number; graphBytes: number;
  loadScores: ReadRun[]; leafQuantiles: ReadRun[];
}

// The child: the read library as the UI server uses it (createReadApi over the instance's roots).
const CHILD = `
import fs from 'node:fs';
import path from 'node:path';
const [repo, runsRoot, home, atStatesArg] = process.argv.slice(1);
const { createReadApi } = await import(path.join(repo, 'src/read/index.ts'));
const { hashCounter } = await import(path.join(repo, 'src/read/scores.ts'));
const api = createReadApi({ runsRoot, home, curvesRepo: null });
const atStates = atStatesArg === 'null' ? null : Number(atStatesArg);
let pick = null;
for (const set of api.listCrawlSets()) {
  if (!set.readable) continue;
  for (const m of set.members) {
    if (!m.scores.present) continue;
    if (atStates !== null && m.states !== atStates) continue;
    if (pick === null || m.states > pick.m.states) pick = { set, m };
  }
}
if (pick === null) { console.error('no measured crawl-set member' + (atStates === null ? '' : ' with ' + atStates + ' states') + ' under ' + runsRoot); process.exit(3); }
const id = pick.m.id;
const one = (fn) => {
  const b = hashCounter.bytes, f = hashCounter.files, c = process.cpuUsage(), t = performance.now();
  fn();
  const wallMs = performance.now() - t, cpu = process.cpuUsage(c);
  return { bytesHashed: hashCounter.bytes - b, filesHashed: hashCounter.files - f, wallMs, cpuUserUs: cpu.user, cpuSystemUs: cpu.system };
};
const loadScores = [], leafQuantiles = [];
for (let i = 0; i < 2; i++) {
  loadScores.push(one(() => api.loadScores(id)));
  leafQuantiles.push(one(() => api.leafQuantiles(pick.set.id, { viewportClass: pick.m.viewportClass, scope: 'page' })));
}
const size = (f) => fs.statSync(path.join(runsRoot, id, f)).size;
console.log(JSON.stringify({ setId: pick.set.id, snapshotId: id, states: pick.m.states, viewportClass: pick.m.viewportClass,
  scoresBytes: size('scores.json'), graphBytes: size('graph.json'), loadScores, leafQuantiles }));
`;

function measure(runs: string, home: string, atStates: number | null): Measured {
  // NODE_OPTIONS is dropped: a Playwright worker's own loader hooks must not reach the child.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", CHILD, REPO_ROOT, runs, home, String(atStates)], {
    cwd: REPO_ROOT, env, encoding: "utf8", timeout: 900_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`the read-library child failed (exit ${r.status ?? r.signal ?? r.error?.message}):\n${r.stderr.trim()}`);
  return JSON.parse(r.stdout) as Measured;
}

/** utime + stime of `pid` in ms (/proc/<pid>/stat), or null where /proc cannot say. */
function cpuMsOf(pid: number): number | null {
  try {
    const fields = fs.readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /s, "").split(" ");
    return ((Number(fields[11]) + Number(fields[12])) * 1000) / 100; // fields 14 and 15, in clock ticks of 1/100 s
  } catch {
    return null;
  }
}

test("read-warm-bytes-hashed: a warm states-table read hashes no byte (C11)", async ({ request }, testInfo) => {
  test.setTimeout(1_200_000);
  const state = readSandboxState();
  expect(state.mode, "a perf instance (C6 mode perf)").toBe("perf");
  const rows = readBudgets().filter((r) => r.view === VIEW && r.asserted_in === SPEC);
  expect(rows.map((r) => r.id), "this spec's rows in budgets.json").toContain("read-warm-bytes-hashed");
  const row = rows.find((r) => r.id === "read-warm-bytes-hashed")!;
  const atStates = state.data === "fixture" ? null : row.at_states;
  const m = measure(state.runs, state.home, atStates);
  const warm = m.loadScores[1].bytesHashed + m.leafQuantiles[1].bytesHashed;

  // One warm states-table page from the instance itself (report only): the server's CPU for it.
  const url = `${state.base_url}/snapshots/${encodeURIComponent(m.snapshotId)}/states`;
  expect((await request.get(url, { timeout: 600_000 })).status(), `GET ${url} (cold)`).toBe(200);
  const cpu0 = cpuMsOf(state.pid);
  const t0 = Date.now();
  const page = await request.get(url, { timeout: 600_000 });
  const serverWallMs = Date.now() - t0;
  const cpu1 = cpuMsOf(state.pid);
  expect(page.status(), `GET ${url} (warm)`).toBe(200);
  const pageBytes = (await page.body()).length;

  const report = {
    instance: { data: state.data, build_sha: state.build_sha, seed: row.seed, at_states: row.at_states },
    member: { set: m.setId, snapshot: m.snapshotId, states: m.states, class: m.viewportClass, scoresBytes: m.scoresBytes, graphBytes: m.graphBytes },
    asserted: { id: row.id, comparator: row.comparator, value: row.value ?? null, actual: warm },
    reported: {
      cold: { loadScores: m.loadScores[0], leafQuantiles: m.leafQuantiles[0] },
      warm: { loadScores: m.loadScores[1], leafQuantiles: m.leafQuantiles[1] },
      serverWarmPage: { cpuMs: cpu0 === null || cpu1 === null ? null : cpu1 - cpu0, wallMs: serverWallMs, htmlBytes: pageBytes },
      loadavg: os.loadavg(),
    },
    nullRows: rows.filter((r) => (r.value === null || r.value === undefined) && !r.reference).map((r) => r.id),
  };
  await testInfo.attach("read-cache-budget.json", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  console.log(`read-cache-budget ${JSON.stringify(report)}`);

  for (const r of rows) {
    if (r.value === null || r.value === undefined) continue; // reported only
    expect(r.id).toBe("read-warm-bytes-hashed"); // the one metric this spec can measure
    expect(holds(warm, r.comparator, r.value), `${r.id}: ${warm} bytes hashed by the warm read ${r.comparator} ${r.value}`).toBe(true);
  }
  expect(m.loadScores[0].bytesHashed + m.leafQuantiles[0].bytesHashed, "the cold read did hash the files (the counter counts)").toBeGreaterThan(0);
});
