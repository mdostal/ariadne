// Client timing of /graph/<id> (ui-graph-view) on the production standalone build: a fresh
// headless Chromium context per load at 1440x900; waits until the canvas phase is ready (or not
// drawn), then reads data-layout-ms / data-interactive-ms (AppGraph), DOMContentLoaded, JS heap,
// and the bytes of the cytoscape and elkjs chunks fetched. Usage: node graph-view.mjs <base> <loads> <id>...
import { chromium } from 'playwright';
import { loadavg } from 'node:os';
const [base, loadsStr, ...ids] = process.argv.slice(2);
const browser = await chromium.launch();
for (const id of ids) {
  for (let i = 0; i < Number(loadsStr); i++) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const js = [];
    page.on('response', async (r) => { if (r.url().endsWith('.js')) { try { js.push({ u: r.url().split('/').pop(), b: (await r.body()).length }); } catch {} } });
    const t0 = Date.now();
    await page.goto(`${base}/graph/${id}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
    const canvas = page.locator('[data-graph-canvas]');
    let phase = null;
    for (let k = 0; k < 900; k++) {
      phase = await canvas.getAttribute('data-layout').catch(() => null);
      if (phase && phase !== 'layout' && phase !== 'loading' && phase !== 'idle') break;
      await page.waitForTimeout(100);
    }
    const a = await canvas.evaluate((el) => ({ layoutMs: el.dataset.layoutMs, interactiveMs: el.dataset.interactiveMs, nodes: el.dataset.stateNodes, routes: el.dataset.routeNodes, edges: el.dataset.edges }));
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { dcl: Math.round(n.domContentLoadedEventEnd), heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null }; });
    const status = (await page.locator('[data-graph-status]').innerText().catch(() => '')).slice(0, 160);
    const big = js.filter((x) => x.b > 100000).map((x) => `${x.u}:${x.b}`);
    console.log(JSON.stringify({ id, load: i + 1, phase, ...a, ...nav, wallMs: Date.now() - t0, bigJs: big, status, load1: loadavg()[0].toFixed(2) }));
    await ctx.close();
  }
}
await browser.close();
