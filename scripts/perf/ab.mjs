// Interleaved A/B wall-time harness (perf-baseline-budgets AC 5):
// Serves two sandbox build directories (or 40-char commit SHAs) side by side on two perf sandbox
// ports via scripts/ui-sandbox.sh, runs at least 10 alternating pairs (A, B, A, B, ...) of the same
// HTTP request, and reports the median of per-pair ratios (B / A) and the minimum ratio alongside
// the 1-minute host load average.
//
// Asserts nothing on wall time (wall time is reported only as an interleaved A/B ratio).
//
// Security (SEC MAJ-2 / SEC MIN-4):
//   - Starts both instances in --mode perf only; local-real data requires --source <folder> and
//     verifies the REAL-DATA marker and null content_sha256.
//   - Uses Node HTTP requests only (no browser; trace: "off", screenshot: "off", video: "off").
//   - Outputs counts, timings, ratios and load averages only; never prints crawled titles, routes
//     or URLs from local-real data.
//   - Always stops both sandbox instances on exit, error or signal.
//
// Usage:
//   node scripts/perf/ab.mjs --build-a <buildDir|sha> --build-b <buildDir|sha> \
//     --path <requestPath> [--pairs 10] [--warmup 1] \
//     [--data fixture | --data local-real --source <setDir>] [--label <name>]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { loadavg } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MEDIA_RECORDING = Object.freeze({ trace: "off", screenshot: "off", video: "off" });
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SANDBOX_SH = join(REPO_ROOT, "scripts", "ui-sandbox.sh");

function parseArgs(argv) {
  let buildA = null;
  let buildB = null;
  let reqPath = null;
  let pairs = 10;
  let warmup = 1;
  let data = "fixture";
  let source = null;
  let label = "ab";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`missing value for ${a}`);
    i++;
    if (a === "--build-a") buildA = v;
    else if (a === "--build-b") buildB = v;
    else if (a === "--path") reqPath = v;
    else if (a === "--pairs") pairs = Number(v);
    else if (a === "--warmup") warmup = Number(v);
    else if (a === "--data") data = v;
    else if (a === "--source") source = v;
    else if (a === "--label") label = v;
    else throw new Error(`unknown option: ${a}`);
  }
  if (!buildA || !buildB) throw new Error("--build-a and --build-b are required");
  if (!reqPath || !reqPath.startsWith("/")) throw new Error("--path must start with /");
  if (!Number.isInteger(pairs) || pairs < 10) throw new Error("--pairs must be an integer >= 10");
  if (!Number.isInteger(warmup) || warmup < 0) throw new Error("--warmup must be an integer >= 0");
  if (data !== "fixture" && data !== "local-real") throw new Error("--data must be fixture or local-real");
  if (data === "local-real" && !source) throw new Error("--source <dir> is required with --data local-real");
  if (data === "fixture" && source) throw new Error("--source is only allowed with --data local-real");
  return { buildA, buildB, reqPath, pairs, warmup, data, source, label };
}

function startPerfInstance(build, data, source) {
  const args = ["start", "--build", build, "--mode", "perf", "--data", data];
  if (data === "local-real") args.push("--source", source);
  const out = execFileSync(SANDBOX_SH, args, { cwd: REPO_ROOT, encoding: "utf8" });
  const lines = out.trim().split("\n").filter(Boolean);
  const statePath = lines[lines.length - 1];
  try {
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    const instDir = dirname(statePath);
    const hasRealDataMarker = existsSync(join(instDir, "REAL-DATA"));
    if (state.mode !== "perf" || state.data !== data || state.stub !== "deny-all") {
      throw new Error(`unexpected sandbox state at ${statePath}: mode=${state.mode} data=${state.data} stub=${state.stub}`);
    }
    if (data === "local-real" && (!hasRealDataMarker || state.content_sha256 !== null || state.seed_id !== null)) {
      throw new Error(`SEC MAJ-2 check failed on local-real instance ${statePath}`);
    }
    if (data === "fixture" && (hasRealDataMarker || !state.content_sha256)) {
      throw new Error(`SEC MAJ-2 check failed on fixture instance ${statePath}`);
    }
    return { statePath, state };
  } catch (err) {
    stopPerfInstance(statePath);
    throw err;
  }
}

function stopPerfInstance(statePath) {
  if (!statePath) return;
  try {
    execFileSync(SANDBOX_SH, ["stop", statePath], { cwd: REPO_ROOT, stdio: "ignore" });
  } catch {}
}

function timedGet(baseUrl, reqPath, timeoutMs = 180_000) {
  return new Promise((resolve, reject) => {
    const t0 = performance.now();
    let bytes = 0;
    const req = http.get(`${baseUrl}${reqPath}`, { timeout: timeoutMs }, (res) => {
      res.on("data", (chunk) => {
        bytes += chunk.length;
      });
      res.on("end", () => {
        const ms = +(performance.now() - t0).toFixed(2);
        const status = res.statusCode ?? 0;
        if (status !== 200) {
          reject(new Error(`GET ${baseUrl} returned HTTP ${status}`));
          return;
        }
        resolve({ ms, bytes, status });
      });
    });
    req.on("timeout", () => req.destroy(new Error(`request timed out after ${timeoutMs} ms`)));
    req.on("error", reject);
  });
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let instA = null;
  let instB = null;
  const cleanup = () => {
    stopPerfInstance(instB?.statePath);
    stopPerfInstance(instA?.statePath);
    instB = null;
    instA = null;
  };
  process.on("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });

  try {
    instA = startPerfInstance(opts.buildA, opts.data, opts.source);
    instB = startPerfInstance(opts.buildB, opts.data, opts.source);
    if (instA.state.port === instB.state.port) {
      throw new Error(`both instances bound the same port ${instA.state.port}`);
    }

    for (let w = 0; w < opts.warmup; w++) {
      await timedGet(instA.state.base_url, opts.reqPath);
      await timedGet(instB.state.base_url, opts.reqPath);
    }

    const load1Start = +loadavg()[0].toFixed(2);
    const pairResults = [];
    for (let p = 1; p <= opts.pairs; p++) {
      const a = await timedGet(instA.state.base_url, opts.reqPath);
      const b = await timedGet(instB.state.base_url, opts.reqPath);
      const ratio = a.ms > 0 ? +(b.ms / a.ms).toFixed(4) : null;
      pairResults.push({
        pair: p,
        aMs: a.ms,
        bMs: b.ms,
        ratio,
        aBytes: a.bytes,
        bBytes: b.bytes,
        load1: +loadavg()[0].toFixed(2),
      });
    }
    const load1End = +loadavg()[0].toFixed(2);

    const ratios = pairResults.map((x) => x.ratio);
    const aTimes = pairResults.map((x) => x.aMs);
    const bTimes = pairResults.map((x) => x.bMs);

    console.log(JSON.stringify({
      kind: "ab",
      label: opts.label,
      media: MEDIA_RECORDING,
      data: opts.data,
      buildShaA: instA.state.build_sha,
      buildShaB: instB.state.build_sha,
      portA: instA.state.port,
      portB: instB.state.port,
      pairs: opts.pairs,
      warmup: opts.warmup,
      medianRatio: +median(ratios).toFixed(4),
      minRatio: +Math.min(...ratios).toFixed(4),
      maxRatio: +Math.max(...ratios).toFixed(4),
      aMedianMs: +median(aTimes).toFixed(2),
      bMedianMs: +median(bTimes).toFixed(2),
      load1Start,
      load1End,
      pairResults,
    }, null, 2));
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error(`ab: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
