// wait-measure.mjs (story drift-skeletons-error): the warm wait of each route view, to decide which views
// get a static skeleton. For each route view of the manifest (C1, kind: route) it opens the view's `loaded`
// page state at its manifest seed, warms it up, then loads it ten times and records, per load, the time
// from navigation start to the view's `primary` content being ready: the element is present and visible
// and, on the App graph, its canvas has left the "idle" and "layout" phases (the graph's layout in the
// browser counts). Server plus client: the clock is the page's own performance.now(), whose zero is the
// navigation start.
//
// A view has a real wait when the minimum of its loads is over 1000 ms (the minimum, because the host is
// loaded and load only adds time). The rule is printed as a verdict beside the figures; nothing asserts it.
//
// Security: the base URL comes from the sandbox state file (C6) only; the instance must be live (pid alive,
// GET / is 200), on 127.0.0.1 at a sandbox port, run the deny-all stub (look or perf mode, so nothing the
// pages do can start a job) and serve the fixture seed. No trace, screenshot or video; Chromium's temp
// files go under TMPDIR. Output goes only under /pantheon/scratch.
//
// Usage (through scripts/env.sh):
//   node --import tsx scripts/perf/wait-measure.mjs --state <instance>/state.json --out <dir under /pantheon/scratch>
//     [--loads 10] [--warmup 2] [--views id,id] [--size desktop]
// Writes <out>/wait-measure.json and <out>/wait-measure.md; prints the table.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import { loadavg } from "node:os";
import { dirname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { fillRoute, loadSizes, loadViews } from "../ui-quality/manifest.ts";

const REAL_WAIT_MS = 1000;
const SCRATCH = "/pantheon/scratch/";

function parseArgs(argv) {
  const o = { state: null, out: null, loads: 10, warmup: 2, views: null, size: "desktop" };
  for (let i = 0; i < argv.length; i += 2) {
    const a = argv[i];
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`missing value for ${a}`);
    if (a === "--state") o.state = v;
    else if (a === "--out") o.out = v;
    else if (a === "--loads") o.loads = Number(v);
    else if (a === "--warmup") o.warmup = Number(v);
    else if (a === "--views") o.views = v.split(",").filter(Boolean);
    else if (a === "--size") o.size = v;
    else throw new Error(`unknown option: ${a}`);
  }
  if (!o.state) throw new Error("--state <state.json> is required");
  if (!o.out) throw new Error("--out <dir under /pantheon/scratch> is required");
  if (!Number.isInteger(o.loads) || o.loads < 1) throw new Error("--loads must be an integer >= 1");
  if (!Number.isInteger(o.warmup) || o.warmup < 0) throw new Error("--warmup must be an integer >= 0");
  const out = resolve(o.out);
  if (!out.startsWith(SCRATCH)) throw new Error(`--out must be under ${SCRATCH}: ${out}`);
  o.out = out;
  return o;
}

function getStatus(url, timeoutMs = 60_000) {
  return new Promise((res, rej) => {
    const req = http.get(url, { timeout: timeoutMs }, (r) => {
      r.resume();
      res(r.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error(`GET ${url} timed out`)));
    req.on("error", rej);
  });
}

async function readState(path) {
  const file = realpathSync(path);
  const s = JSON.parse(readFileSync(file, "utf8"));
  const fail = (why) => {
    throw new Error(`${file}: ${why}`);
  };
  if (s.schema !== 1) fail("not a C6 schema 1 state file");
  if (s.data !== "fixture") fail(`data is ${JSON.stringify(s.data)}; only a fixture instance is measured here`);
  if (s.stub !== "deny-all" || (s.mode !== "perf" && s.mode !== "look")) fail("needs a look or perf instance (deny-all stub)");
  if (!Number.isInteger(s.port) || s.port < 3310 || s.port > 3399 || s.base_url !== `http://127.0.0.1:${s.port}`) fail("base_url must be http://127.0.0.1:<3310-3399>");
  if (!Number.isInteger(s.pid) || s.pid <= 1) fail("no valid pid");
  try {
    process.kill(s.pid, 0);
  } catch {
    fail(`pid ${s.pid} is not alive`);
  }
  const st = await getStatus(`${s.base_url}/`);
  if (st !== 200) fail(`GET ${s.base_url}/ returned ${st}`);
  const index = JSON.parse(readFileSync(join(dirname(file), "seed-index.json"), "utf8"));
  if (index.seed_id !== s.seed_id) fail("the instance's seed-index.json names another seed id");
  return { file, state: s, index };
}

/** Runs in the page: performance.now() once the primary content is ready, else false. */
function readyAt({ primary }) {
  const visible = (el) => el.getClientRects().length > 0 && (typeof el.checkVisibility !== "function" || el.checkVisibility());
  if (![...document.querySelectorAll(primary)].some(visible)) return false;
  const canvas = document.querySelector("[data-graph-canvas]");
  if (canvas) {
    const phase = canvas.getAttribute("data-layout");
    if (phase === "idle" || phase === "layout") return false;
  }
  return performance.now();
}

async function oneLoad(page, url, primary) {
  const resp = await page.goto(url, { waitUntil: "commit", timeout: 120_000 });
  const handle = await page.waitForFunction(readyAt, { primary }, { polling: "raf", timeout: 120_000 });
  const ms = await handle.jsonValue();
  const phase = await page.evaluate(() => document.querySelector("[data-graph-canvas]")?.getAttribute("data-layout") ?? null);
  return { ms: Math.round(ms), status: resp?.status() ?? 0, load1: +loadavg()[0].toFixed(2), phase };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const { file, state, index } = await readState(o.state);
  const sizes = loadSizes();
  const size = sizes[o.size];
  if (!size) throw new Error(`no size ${o.size} in the manifest (C15)`);
  let views = loadViews({ sizes }).filter((v) => v.kind === "route");
  if (o.views) views = views.filter((v) => o.views.includes(v.id));
  mkdirSync(o.out, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const rows = [];
  try {
    for (const v of views) {
      const key = v.page_states.loaded;
      const entry = index.sets?.[v.seed]?.[key];
      if (!entry) throw new Error(`${v.id}: the seed index has no ${v.seed} / ${key}`);
      const path = fillRoute(v.route, entry.params ?? {});
      const url = `${state.base_url}${path}`;
      // A fresh context per view (no screenshots, trace or video are ever started).
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.scale, hasTouch: size.touch, isMobile: size.touch });
      const page = await ctx.newPage();
      try {
        for (let i = 0; i < o.warmup; i++) await oneLoad(page, url, v.primary);
        const loads = [];
        for (let i = 0; i < o.loads; i++) loads.push(await oneLoad(page, url, v.primary));
        const figures = loads.map((l) => l.ms);
        const min = Math.min(...figures);
        const row = {
          view: v.id,
          page_state: key,
          path,
          status: loads[0].status,
          figures,
          min,
          median: [...figures].sort((a, b) => a - b)[Math.floor(figures.length / 2)],
          load1: loads.map((l) => l.load1),
          graph_phase: loads[0].phase,
          real_wait: min > REAL_WAIT_MS,
          borderline: Math.abs(min - REAL_WAIT_MS) <= REAL_WAIT_MS * 0.1,
        };
        rows.push(row);
        console.log(`${v.id.padEnd(17)} min ${String(min).padStart(5)} ms  ${row.real_wait ? "REAL WAIT" : "no wait  "}${row.borderline ? " (borderline)" : ""}  [${figures.join(", ")}]  load ${row.load1[0]}-${row.load1.at(-1)}`);
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }

  const record = {
    schema: 1,
    measured_at: new Date().toISOString(),
    rule: `real wait when the minimum of ${o.loads} warm loads is over ${REAL_WAIT_MS} ms (borderline: within 10%)`,
    ready: "primary (C1) present and visible; on a page with [data-graph-canvas], its data-layout is no longer idle or layout",
    clock: "performance.now() in the page at the first animation frame where ready holds (zero = navigation start)",
    state_file: file,
    build_sha: state.build_sha,
    seed_id: state.seed_id,
    mode: state.mode,
    data: state.data,
    size: { name: o.size, ...size },
    warmup: o.warmup,
    loads: o.loads,
    load_avg_end: loadavg().map((x) => +x.toFixed(2)),
    views: rows,
    listed: rows.filter((r) => r.real_wait).map((r) => r.view),
  };
  writeFileSync(join(o.out, "wait-measure.json"), `${JSON.stringify(record, null, 2)}\n`);
  const md = [
    `# Warm waits per route view`,
    ``,
    `Build ${state.build_sha}, seed ${state.seed_id}, mode ${state.mode}, size ${o.size} (${size.width}x${size.height}), ${o.warmup} warm-up + ${o.loads} loads each.`,
    `Rule: ${record.rule}. Ready: ${record.ready}.`,
    ``,
    `| View | Loads (ms) | Min | Verdict | Load avg (1 min) |`,
    `|---|---|---|---|---|`,
    ...rows.map((r) => `| ${r.view} | ${r.figures.join(", ")} | ${r.min} | ${r.real_wait ? "real wait" : "no skeleton"}${r.borderline ? " (borderline)" : ""} | ${Math.min(...r.load1)}-${Math.max(...r.load1)} |`),
    ``,
    `Listed: ${record.listed.length ? record.listed.join(", ") : "none"}.`,
    ``,
  ].join("\n");
  writeFileSync(join(o.out, "wait-measure.md"), md);
  console.log(`listed: ${record.listed.length ? record.listed.join(", ") : "none"}`);
  console.log(join(o.out, "wait-measure.json"));
}

main().catch((e) => {
  console.error(`wait-measure: ${e.message}`);
  process.exit(1);
});
