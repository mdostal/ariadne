// Browser profiling over CDP (Performance.getMetrics: TaskDuration, ScriptDuration, LayoutDuration)
// plus DOM/HTML/request/layout-run/screenshot counts across desktop (1440x900, 1x CPU) and phone
// (390x844, scale 2, touch, 4x CPU throttling via Emulation.setCPUThrottlingRate), reporting phone
// timings as ratios to the unthrottled desktop values.
//
// Security (SEC MAJ-2 / SEC MIN-4):
//   - Accepts only a live perf sandbox instance (mode === "perf", PID alive, GET / === 200).
//   - Trace, screenshot and video recording are explicitly off (trace: "off", screenshot: "off",
//     video: "off"). No capture root is written.
//   - Outputs counts, bytes, timings, ratios and 1-minute host load average only; never prints
//     crawled titles, routes or URLs from the served data.
//   - Never asserts wall time.
//
// Usage:
//   node scripts/perf/cdp-profile.mjs --state <instance/state.json> \
//     [--loads 1] [--profiles desktop,phone] [--second-visit] \
//     --row <view>=<path> [--row <view>=<path> ...]
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import http from "node:http";
import { loadavg } from "node:os";
import { chromium } from "playwright";

const MEDIA_RECORDING = Object.freeze({ trace: "off", screenshot: "off", video: "off" });

const PROFILES = Object.freeze({
  desktop: {
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    hasTouch: false,
    isMobile: false,
    cpuThrottle: 1,
  },
  phone: {
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    cpuThrottle: 4,
  },
});

function parseArgs(argv) {
  let statePath = null;
  let loads = 1;
  let profiles = ["desktop", "phone"];
  let secondVisit = false;
  const rows = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--second-visit") {
      secondVisit = true;
      continue;
    }
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`missing value for ${a}`);
    i++;
    if (a === "--state") statePath = v;
    else if (a === "--loads") loads = Number(v);
    else if (a === "--profiles") profiles = v.split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--row") {
      const eq = v.indexOf("=");
      if (eq < 1) throw new Error(`--row must be <view>=<path>, got ${v}`);
      rows.push({ view: v.slice(0, eq), path: v.slice(eq + 1) });
    } else {
      throw new Error(`unknown option: ${a}`);
    }
  }
  if (!statePath) throw new Error("--state <state.json> is required");
  if (!Number.isInteger(loads) || loads < 1) throw new Error("--loads must be an integer >= 1");
  if (rows.length === 0) throw new Error("at least one --row <view>=<path> is required");
  for (const p of profiles) {
    if (!Object.hasOwn(PROFILES, p)) throw new Error(`unknown profile: ${p} (expected desktop or phone)`);
  }
  return { statePath, loads, profiles, secondVisit, rows };
}

function httpGetStatus(url, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error(`GET ${url} timed out after ${timeoutMs} ms`)));
    req.on("error", reject);
  });
}

async function loadPerfState(statePath) {
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  if (state.mode !== "perf") {
    throw new Error(`${statePath}: mode is ${JSON.stringify(state.mode)}, expected "perf"`);
  }
  if (state.stub !== "deny-all") {
    throw new Error(`${statePath}: stub is ${JSON.stringify(state.stub)}, expected "deny-all"`);
  }
  const instDir = dirname(statePath);
  const hasRealDataMarker = existsSync(join(instDir, "REAL-DATA"));
  if (state.data === "local-real" && (!hasRealDataMarker || state.content_sha256 !== null || state.seed_id !== null)) {
    throw new Error(`${statePath}: SEC MAJ-2 check failed on local-real perf instance`);
  }
  if (state.data === "fixture" && (hasRealDataMarker || !state.content_sha256)) {
    throw new Error(`${statePath}: SEC MAJ-2 check failed on fixture perf instance`);
  }
  if (typeof state.pid !== "number" || !Number.isInteger(state.pid) || state.pid <= 1) {
    throw new Error(`${statePath}: missing valid pid`);
  }
  try {
    process.kill(state.pid, 0);
  } catch {
    throw new Error(`${statePath}: pid ${state.pid} is not alive`);
  }
  if (typeof state.base_url !== "string" || !state.base_url.startsWith("http://127.0.0.1:")) {
    throw new Error(`${statePath}: base_url must be loopback http://127.0.0.1:<port>`);
  }
  const status = await httpGetStatus(`${state.base_url}/`);
  if (status !== 200) {
    throw new Error(`${statePath}: GET ${state.base_url}/ returned ${status}, expected 200`);
  }
  return state;
}

function metricsMap(res) {
  const m = new Map();
  for (const entry of res.metrics ?? []) m.set(entry.name, entry.value);
  return m;
}

function metricDeltaMs(before, after, name, resetOnNav = false) {
  const b = resetOnNav ? 0 : (before.get(name) ?? 0);
  const a = after.get(name) ?? 0;
  return +Math.max(0, (a - b) * 1000).toFixed(2);
}

function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function waitGraphSettle(page) {
  const canvas = page.locator("[data-graph-canvas]");
  if ((await canvas.count()) === 0) return null;
  let phase = null;
  for (let k = 0; k < 900; k++) {
    phase = await canvas.getAttribute("data-layout").catch(() => null);
    if (phase && phase !== "layout" && phase !== "loading" && phase !== "idle") break;
    await page.waitForTimeout(100);
  }
  return canvas.evaluate((el) => ({
    phase: el.dataset.layout ?? null,
    layoutRuns: el.dataset.layoutRuns !== undefined ? Number(el.dataset.layoutRuns) : null,
    layoutMsAttr: el.dataset.layoutMs !== undefined ? Number(el.dataset.layoutMs) : null,
    interactiveMsAttr: el.dataset.interactiveMs !== undefined ? Number(el.dataset.interactiveMs) : null,
    stateNodes: el.dataset.stateNodes !== undefined ? Number(el.dataset.stateNodes) : null,
    routeNodes: el.dataset.routeNodes !== undefined ? Number(el.dataset.routeNodes) : null,
    edges: el.dataset.edges !== undefined ? Number(el.dataset.edges) : null,
  }));
}

async function measureOne(browser, baseUrl, row, profileName, loadIndex, secondVisit) {
  const prof = PROFILES[profileName];
  // SEC MIN-4: no recordVideo, no tracing, no screenshots.
  const ctx = await browser.newContext({
    viewport: prof.viewport,
    deviceScaleFactor: prof.deviceScaleFactor,
    hasTouch: prof.hasTouch,
    isMobile: prof.isMobile,
  });
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Performance.enable");
    if (prof.cpuThrottle > 1) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: prof.cpuThrottle });
    }

    let requestCount = 0;
    let screenshotRequests = 0;
    const distinctScreenshotSnapshots = new Set();
    let docDecodedBytesFallback = null;

    page.on("request", (req) => {
      requestCount += 1;
      const m = req.url().match(/\/api\/screenshot\/([^/]+)\/([^/?#]+)/);
      if (m) {
        screenshotRequests += 1;
        distinctScreenshotSnapshots.add(m[1]);
      }
    });
    page.on("response", async (res) => {
      if (res.request().resourceType() === "document" && docDecodedBytesFallback === null) {
        try {
          const buf = await res.body();
          docDecodedBytesFallback = buf.length;
        } catch {}
      }
    });

    const originBefore = await page.evaluate(() => performance.timeOrigin);
    const mBefore = metricsMap(await cdp.send("Performance.getMetrics"));
    const t0 = performance.now();
    const resp = await page.goto(`${baseUrl}${row.path}`, { waitUntil: "load", timeout: 180_000 });
    const httpStatus = resp ? resp.status() : 0;
    let graphInfo = null;
    if (row.view === "app-graph") {
      graphInfo = await waitGraphSettle(page);
    }
    await page.waitForTimeout(500);
    const wallMs = +(performance.now() - t0).toFixed(1);
    const mAfter = metricsMap(await cdp.send("Performance.getMetrics"));
    const originAfter = await page.evaluate(() => performance.timeOrigin);
    const navReset = originAfter !== originBefore;

    const dom = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      return {
        htmlBytes: nav ? Math.round(nav.decodedBodySize) : 0,
        transferBytes: nav ? Math.round(nav.transferSize) : 0,
        dclMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadMs: nav ? Math.round(nav.loadEventEnd) : null,
        domNodes: document.getElementsByTagName("*").length,
        tableRows: document.querySelectorAll("tbody tr").length,
      };
    });

    const htmlBytes = dom.htmlBytes > 0 ? dom.htmlBytes : (docDecodedBytesFallback ?? 0);
    const result = {
      kind: "sample",
      view: row.view,
      profile: profileName,
      cpuThrottle: prof.cpuThrottle,
      media: MEDIA_RECORDING,
      load: loadIndex + 1,
      httpStatus,
      htmlBytes,
      transferBytes: dom.transferBytes,
      domNodes: dom.domNodes,
      tableRows: dom.tableRows,
      requests: requestCount,
      screenshotRequests,
      distinctScreenshotSnapshots: distinctScreenshotSnapshots.size,
      taskMs: metricDeltaMs(mBefore, mAfter, "TaskDuration", navReset),
      scriptMs: metricDeltaMs(mBefore, mAfter, "ScriptDuration", navReset),
      layoutMs: metricDeltaMs(mBefore, mAfter, "LayoutDuration", navReset),
      wallMs,
      dclMs: dom.dclMs,
      loadMs: dom.loadMs,
      load1: +loadavg()[0].toFixed(2),
    };
    if (graphInfo) result.graph = graphInfo;

    if (secondVisit && row.view === "app-graph") {
      // Navigate away and back in the same browser context to test second-visit caching (layout_runs).
      await page.goto(`${baseUrl}/progress`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      const originBefore2 = await page.evaluate(() => performance.timeOrigin);
      const mBefore2 = metricsMap(await cdp.send("Performance.getMetrics"));
      const t2 = performance.now();
      await page.goto(`${baseUrl}${row.path}`, { waitUntil: "load", timeout: 180_000 });
      const graphInfo2 = await waitGraphSettle(page);
      await page.waitForTimeout(300);
      const wallMs2 = +(performance.now() - t2).toFixed(1);
      const originAfter2 = await page.evaluate(() => performance.timeOrigin);
      const mAfter2 = metricsMap(await cdp.send("Performance.getMetrics"));
      const navReset = originAfter2 !== originBefore2;
      result.secondVisit = {
        graph: graphInfo2,
        taskMs: metricDeltaMs(mBefore2, mAfter2, "TaskDuration", navReset),
        scriptMs: metricDeltaMs(mBefore2, mAfter2, "ScriptDuration", navReset),
        layoutMs: metricDeltaMs(mBefore2, mAfter2, "LayoutDuration", navReset),
        wallMs: wallMs2,
        load1: +loadavg()[0].toFixed(2),
      };
    }

    return result;
  } finally {
    await ctx.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const state = await loadPerfState(opts.statePath);
  const browser = await chromium.launch({ headless: true });
  try {
    const byViewProfile = new Map();
    for (const row of opts.rows) {
      for (const profileName of opts.profiles) {
        const samples = [];
        for (let i = 0; i < opts.loads; i++) {
          const s = await measureOne(browser, state.base_url, row, profileName, i, opts.secondVisit);
          samples.push(s);
          console.log(JSON.stringify(s));
        }
        byViewProfile.set(`${row.view}|${profileName}`, samples);
      }
      if (opts.profiles.includes("desktop") && opts.profiles.includes("phone")) {
        const desk = byViewProfile.get(`${row.view}|desktop`) ?? [];
        const phone = byViewProfile.get(`${row.view}|phone`) ?? [];
        const ratioOf = (key) => {
          const d = median(desk.map((x) => x[key]));
          const p = median(phone.map((x) => x[key]));
          if (d === null || p === null || d === 0) return null;
          return +(p / d).toFixed(3);
        };
        const summary = {
          kind: "phone-ratio",
          view: row.view,
          taskRatio: ratioOf("taskMs"),
          scriptRatio: ratioOf("scriptMs"),
          layoutRatio: ratioOf("layoutMs"),
          wallRatio: ratioOf("wallMs"),
          desktopTaskMs: median(desk.map((x) => x.taskMs)),
          phoneTaskMs: median(phone.map((x) => x.taskMs)),
          desktopScriptMs: median(desk.map((x) => x.scriptMs)),
          phoneScriptMs: median(phone.map((x) => x.scriptMs)),
          desktopLayoutMs: median(desk.map((x) => x.layoutMs)),
          phoneLayoutMs: median(phone.map((x) => x.layoutMs)),
          load1: +loadavg()[0].toFixed(2),
        };
        console.log(JSON.stringify(summary));
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`cdp-profile: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
