// Task-level measure for the states table (perf-baseline-budgets AC 6):
//   Task: open the states table of a snapshot, sort across all states by one leaf (--leaf, --dir),
//   and reach the state ranked N (--rank, 1-indexed) by opening its state detail view.
// Reports total HTTP requests, HTML/decoded/transfer bytes, and browser CDP CPU timings
// (TaskDuration, ScriptDuration, LayoutDuration) with 1-minute host load average beside them.
//
// Security (SEC MAJ-2 / SEC MIN-4):
//   - Accepts only a live perf sandbox instance (mode === "perf", PID alive, GET / === 200).
//   - Trace, screenshot and video recording are explicitly off (trace: "off", screenshot: "off",
//     video: "off"). No capture root is written.
//   - Never prints crawled titles, routes or URLs from the served data.
//   - Never asserts wall time.
//
// Usage:
//   node scripts/perf/task-measure.mjs --state <instance/state.json> --snapshot <snapshotId> \
//     [--leaf items.controls] [--dir asc|desc] [--rank 15]
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import http from "node:http";
import { loadavg } from "node:os";
import { chromium } from "playwright";

const MEDIA_RECORDING = Object.freeze({ trace: "off", screenshot: "off", video: "off" });

function parseArgs(argv) {
  let statePath = null;
  let snapshotId = null;
  let leaf = "items.controls";
  let dir = "asc";
  let rank = 15;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`missing value for ${a}`);
    i++;
    if (a === "--state") statePath = v;
    else if (a === "--snapshot") snapshotId = v;
    else if (a === "--leaf") leaf = v;
    else if (a === "--dir") dir = v;
    else if (a === "--rank") rank = Number(v);
    else throw new Error(`unknown option: ${a}`);
  }
  if (!statePath) throw new Error("--state <state.json> is required");
  if (!snapshotId) throw new Error("--snapshot <snapshotId> is required");
  if (dir !== "asc" && dir !== "desc") throw new Error("--dir must be asc or desc");
  if (!/^[a-z0-9._-]+$/i.test(leaf)) throw new Error(`invalid --leaf identifier: ${JSON.stringify(leaf)}`);
  if (!Number.isInteger(rank) || rank < 1) throw new Error("--rank must be an integer >= 1");
  return { statePath, snapshotId, leaf, dir, rank };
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
  if (status !== 200) throw new Error(`${statePath}: GET ${state.base_url}/ returned ${status}`);
  return state;
}

function metricsMap(res) {
  const m = new Map();
  for (const entry of res.metrics ?? []) m.set(entry.name, entry.value);
  return m;
}

function round2(n) {
  return +Number(n).toFixed(2);
}

async function waitNavDone(page, prevUrl, prevOrigin, triggerFn) {
  await triggerFn();
  await page.waitForFunction(
    ([oldUrl, oldOrigin]) => {
      if (window.location.href === oldUrl) return false;
      if (document.readyState !== "complete") return false;
      if (performance.timeOrigin !== oldOrigin) {
        const nav = performance.getEntriesByType("navigation")[0];
        return Boolean(nav && nav.loadEventEnd > 0);
      }
      return true;
    },
    [prevUrl, prevOrigin],
    { timeout: 180_000 },
  );
  await page.waitForTimeout(200);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const state = await loadPerfState(opts.statePath);
  const browser = await chromium.launch({ headless: true });
  try {
    // SEC MIN-4: no recordVideo, no tracing, no screenshots.
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send("Performance.enable");
      await cdp.send("Network.enable");

      let cdpRequests = 0;
      let cdpTransferBytes = 0;
      let cdpDecodedBytes = 0;
      let cdpHtmlBytes = 0;

      cdp.on("Network.responseReceived", () => {
        cdpRequests += 1;
      });
      cdp.on("Network.loadingFinished", (ev) => {
        cdpTransferBytes += ev.encodedDataLength ?? 0;
      });
      page.on("response", async (res) => {
        try {
          const buf = await res.body();
          cdpDecodedBytes += buf.length;
          if (res.request().resourceType() === "document") cdpHtmlBytes += buf.length;
        } catch {}
      });

      const snapshotNet = () => ({
        requests: cdpRequests,
        htmlBytes: cdpHtmlBytes,
        decodedBytes: cdpDecodedBytes,
        transferBytes: Math.round(cdpTransferBytes),
      });

      // Measure a single navigation action cleanly, handling both cross-document loads (where
      // Chromium resets Performance.getMetrics TaskDuration/ScriptDuration/LayoutDuration to 0)
      // and same-document (SPA) navigations (where counters continue monotonically).
      const measureNav = async (fn) => {
        const beforeNet = snapshotNet();
        const beforeOrigin = await page.evaluate(() => performance.timeOrigin);
        const beforeCdp = metricsMap(await cdp.send("Performance.getMetrics"));
        const t0 = performance.now();
        await fn();
        const wallMs = +(performance.now() - t0).toFixed(1);
        const afterOrigin = await page.evaluate(() => performance.timeOrigin);
        const afterCdp = metricsMap(await cdp.send("Performance.getMetrics"));
        const afterNet = snapshotNet();
        const fullNav = afterOrigin !== beforeOrigin;

        const cdpMetric = (name) => {
          const a = afterCdp.get(name) ?? 0;
          const b = fullNav ? 0 : (beforeCdp.get(name) ?? 0);
          return round2(Math.max(0, (a - b) * 1000));
        };

        let htmlBytes = afterNet.htmlBytes - beforeNet.htmlBytes;
        let decodedBytes = afterNet.decodedBytes - beforeNet.decodedBytes;
        let transferBytes = afterNet.transferBytes - beforeNet.transferBytes;
        if (fullNav) {
          const timing = await page.evaluate(() => {
            const nav = performance.getEntriesByType("navigation")[0];
            const res = performance.getEntriesByType("resource");
            return {
              docDecoded: nav ? Math.round(nav.decodedBodySize || 0) : 0,
              docTransfer: nav ? Math.round(nav.transferSize || 0) : 0,
              resDecoded: res.reduce((acc, r) => acc + Math.round(r.decodedBodySize || 0), 0),
              resTransfer: res.reduce((acc, r) => acc + Math.round(r.transferSize || 0), 0),
            };
          });
          if (timing.docDecoded > 0) htmlBytes = timing.docDecoded;
          const timingDecoded = timing.docDecoded + timing.resDecoded;
          if (timingDecoded > decodedBytes) decodedBytes = timingDecoded;
          const timingTransfer = timing.docTransfer + timing.resTransfer;
          if (timingTransfer > transferBytes) transferBytes = timingTransfer;
        }

        return {
          requests: afterNet.requests - beforeNet.requests,
          htmlBytes,
          decodedBytes,
          transferBytes,
          taskMs: cdpMetric("TaskDuration"),
          scriptMs: cdpMetric("ScriptDuration"),
          layoutMs: cdpMetric("LayoutDuration"),
          wallMs,
        };
      };

      const combineNavs = (stepName, navs, extra) => ({
        step: stepName,
        requests: navs.reduce((a, n) => a + n.requests, 0),
        htmlBytes: navs.reduce((a, n) => a + n.htmlBytes, 0),
        decodedBytes: navs.reduce((a, n) => a + n.decodedBytes, 0),
        transferBytes: navs.reduce((a, n) => a + n.transferBytes, 0),
        taskMs: round2(navs.reduce((a, n) => a + n.taskMs, 0)),
        scriptMs: round2(navs.reduce((a, n) => a + n.scriptMs, 0)),
        layoutMs: round2(navs.reduce((a, n) => a + n.layoutMs, 0)),
        wallMs: +(navs.reduce((a, n) => a + n.wallMs, 0)).toFixed(1),
        ...(extra ?? {}),
      });

      const steps = [];
      const tStart = performance.now();

      // Step 1: open the states table (`?view=all`: the route opens on its summary view, the table is "All")
      const openNav = await measureNav(async () => {
        const resp = await page.goto(
          `${state.base_url}/snapshots/${encodeURIComponent(opts.snapshotId)}/states?view=all`,
          { waitUntil: "load", timeout: 180_000 },
        );
        if (!resp || resp.status() !== 200) throw new Error(`states table returned HTTP ${resp?.status() ?? 0}`);
        await page.waitForTimeout(200);
      });
      const openRows = await page.locator("tbody tr").count();
      steps.push(combineNavs("open-states-table", [openNav], { rowsOnPage: openRows }));

      // Step 2: sort across all states by the chosen leaf in the requested direction
      const sortNavs = [];
      const th = page.locator(`th[data-sort-col="${opts.leaf}"]`);
      if ((await th.count()) === 0) {
        throw new Error(`leaf column "${opts.leaf}" is not visible on the default states table`);
      }
      const wantAria = opts.dir === "asc" ? "ascending" : "descending";
      for (let attempt = 0; attempt < 2; attempt++) {
        const cur = await th.getAttribute("aria-sort");
        if (cur === wantAria) break;
        const nav = await measureNav(async () => {
          const prevUrl = page.url();
          const prevOrigin = await page.evaluate(() => performance.timeOrigin);
          await waitNavDone(page, prevUrl, prevOrigin, () => th.locator("button.sort-btn").click());
        });
        sortNavs.push(nav);
      }
      const finalAria = await th.getAttribute("aria-sort");
      if (finalAria !== wantAria) {
        throw new Error(`expected aria-sort=${wantAria} on ${opts.leaf}, got ${finalAria}`);
      }
      const sortedRows = await page.locator("tbody tr").count();
      steps.push(combineNavs("sort-by-leaf", sortNavs, { rowsOnPage: sortedRows, ariaSort: finalAria }));

      // Step 3: reach the state ranked N (supporting both single-page baseline and paginated Step 6 builds)
      const reachNavs = [];
      let seenBefore = 0;
      let pagesVisited = 1;
      let detailDomNodes = 0;
      while (true) {
        const rowsHere = await page.locator("tbody tr").count();
        if (rowsHere === 0) throw new Error(`no rows found while seeking rank ${opts.rank}`);
        if (opts.rank <= seenBefore + rowsHere) {
          const localIdx = opts.rank - seenBefore - 1;
          const link = page.locator("tbody tr").nth(localIdx).locator('a[href*="/states/"]').first();
          if ((await link.count()) === 0) {
            throw new Error(`rank ${opts.rank} row (local index ${localIdx}) has no state link`);
          }
          const nav = await measureNav(async () => {
            const prevUrl = page.url();
            const prevOrigin = await page.evaluate(() => performance.timeOrigin);
            await waitNavDone(page, prevUrl, prevOrigin, () => link.click());
          });
          reachNavs.push(nav);
          detailDomNodes = await page.evaluate(() => document.getElementsByTagName("*").length);
          break;
        }
        seenBefore += rowsHere;
        const nextLink = page.locator('nav.pager a[rel="next"], .pager a:has-text("Next")').first();
        if ((await nextLink.count()) === 0) {
          throw new Error(`rank ${opts.rank} exceeds total rows (${seenBefore}) with no next page`);
        }
        const nav = await measureNav(async () => {
          const prevUrl = page.url();
          const prevOrigin = await page.evaluate(() => performance.timeOrigin);
          await waitNavDone(page, prevUrl, prevOrigin, () => nextLink.click());
        });
        reachNavs.push(nav);
        pagesVisited += 1;
      }
      steps.push(combineNavs("reach-rank-n", reachNavs, { pagesVisited, detailDomNodes }));

      const totalWallMs = +(performance.now() - tStart).toFixed(1);
      const totals = {
        requests: steps.reduce((a, s) => a + s.requests, 0),
        htmlBytes: steps.reduce((a, s) => a + s.htmlBytes, 0),
        decodedBytes: steps.reduce((a, s) => a + s.decodedBytes, 0),
        transferBytes: steps.reduce((a, s) => a + s.transferBytes, 0),
        taskMs: round2(steps.reduce((a, s) => a + s.taskMs, 0)),
        scriptMs: round2(steps.reduce((a, s) => a + s.scriptMs, 0)),
        layoutMs: round2(steps.reduce((a, s) => a + s.layoutMs, 0)),
      };

      console.log(JSON.stringify({
        kind: "task-measure",
        media: MEDIA_RECORDING,
        leaf: opts.leaf,
        dir: opts.dir,
        rank: opts.rank,
        requests: totals.requests,
        htmlBytes: totals.htmlBytes,
        decodedBytes: totals.decodedBytes,
        transferBytes: totals.transferBytes,
        taskMs: totals.taskMs,
        scriptMs: totals.scriptMs,
        layoutMs: totals.layoutMs,
        wallMs: totalWallMs,
        load1: +loadavg()[0].toFixed(2),
        steps,
      }));
    } finally {
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(`task-measure: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
