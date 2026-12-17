// In-page axe-core cost per page per viewport (the Epic 2 a11y audit is not built yet: this is the
// per-state estimate for "audit seconds x 3 viewports"). Injects ui/node_modules/axe-core/axe.min.js
// and times axe.run(document) inside the page, 3 runs per page per viewport (first run separately).
// Usage: node axe-cost.mjs <url>...
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
const axe = readFileSync(new URL('../../ui/node_modules/axe-core/axe.min.js', import.meta.url), 'utf8');
const vps = { desktop: { width: 1440, height: 900 }, tablet: { width: 768, height: 1024, isMobile: true, hasTouch: true }, mobile: { width: 390, height: 844, isMobile: true, hasTouch: true } };
const browser = await chromium.launch();
for (const url of process.argv.slice(2)) for (const [vp, o] of Object.entries(vps)) {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: o.height }, isMobile: !!o.isMobile, hasTouch: !!o.hasTouch, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForTimeout(500);
  const tInject = Date.now(); await page.addScriptTag({ content: axe }); const injectMs = Date.now() - tInject;
  const runs = [];
  for (let i = 0; i < 4; i++) runs.push(await page.evaluate(async () => { const t0 = performance.now(); const r = await window.axe.run(document); return { ms: Math.round(performance.now() - t0), violations: r.violations.length }; }));
  const dom = await page.evaluate(() => document.getElementsByTagName('*').length);
  console.log(JSON.stringify({ url: url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ''), vp, domNodes: dom, injectMs, firstMs: runs[0].ms, warmMs: runs.slice(1).map((r) => r.ms), load1: loadavg()[0].toFixed(2) }));
  await ctx.close();
}
await browser.close();
