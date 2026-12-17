// Client timing of /snapshots/<id>/states: a fresh Chromium context per load; navigation timing
// (responseEnd, DOMContentLoaded, load), rows rendered, total main-thread long-task ms, JS heap.
// Usage: node states-client.mjs <base> <loads> <id>...
import { chromium } from 'playwright';
import { loadavg } from 'node:os';
const [base, loadsStr, ...ids] = process.argv.slice(2);
const browser = await chromium.launch();
for (const id of ids) for (let i = 0; i < Number(loadsStr); i++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__lt = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt += e.duration; }).observe({ type: 'longtask', buffered: true }); });
  await page.goto(`${base}/snapshots/${id}/states`, { waitUntil: 'load', timeout: 180000 });
  await page.waitForTimeout(1000);
  const r = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { ttfb: Math.round(n.responseStart), responseEnd: Math.round(n.responseEnd), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), htmlKB: Math.round(n.decodedBodySize / 1024), transferKB: Math.round(n.transferSize / 1024), rows: document.querySelectorAll('tbody tr').length, longTaskMs: Math.round(window.__lt), heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6), domNodes: document.getElementsByTagName('*').length }; });
  console.log(JSON.stringify({ id, load: i + 1, ...r, load1: loadavg()[0].toFixed(2) }));
  await ctx.close();
}
await browser.close();
