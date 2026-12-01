// End to end: build a site from two small synthetic runs, open it from file:// in Chromium at
// desktop and phone sizes, and drive search, filters, the panel and the exports.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { CHART_DEFAULTS } from '../src/chart-config.ts';
import { buildSite } from '../src/chart-site.ts';
import { demoGraph } from './chart-helpers.ts';

let browser: Browser;
let site: string;

before(async () => {
  browser = await chromium.launch();
  const root = mkdtempSync(join(tmpdir(), 'ariadne-chart-'));
  // a real PNG for the "settings" screenshot, stored as the crawler stores one (screens/<id>.png, D8)
  const p = await browser.newPage({ viewport: { width: 320, height: 200 } });
  await p.setContent('<h1>Settings</h1>');
  const png = await p.screenshot({ type: 'png' });
  await p.close();
  const runs: string[] = [];
  for (const [name, w, h] of [['desktop', 1280, 800], ['phone', 390, 844]] as const) {
    const g = demoGraph(`demo-${name}`, { name, width: w, height: h });
    g.states.find((s) => s.id === 'settings')!.screenshot = { path: 'screens/settings.png', kind: 'full-page', format: 'png', width: 320, height: 200, scrollX: 0, scrollY: 0 };
    // A path that leaves screens/ is never copied into the site.
    g.states.find((s) => s.id === 'home')!.screenshot = { path: '../graph.json', kind: 'full-page', format: 'png', width: 320, height: 200, scrollX: 0, scrollY: 0 };
    const dir = join(root, `run-${name}`);
    mkdirSync(join(dir, 'screens'), { recursive: true });
    writeFileSync(join(dir, 'graph.json'), JSON.stringify(g));
    writeFileSync(join(dir, 'screens/settings.png'), png);
    runs.push(dir);
  }
  site = join(root, 'site');
  const { files } = await buildSite({ runs, outDir: site, config: CHART_DEFAULTS, ariadneVersion: 'test' });
  assert.ok(files.includes('index.html') && files.includes('data.js') && files.includes('vendor/cytoscape.min.js'));
  assert.ok(existsSync(join(site, 'shots/demo-desktop/settings.png')));
  assert.deepEqual(readdirSync(join(site, 'shots/demo-desktop')), ['settings.png']);
  assert.match(readFileSync(join(site, 'svg/demo-phone.svg'), 'utf8'), /^<svg/);
});

after(async () => {
  await browser?.close();
});

for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`viewer works from file:// on ${name}`, { timeout: 90_000 }, async () => {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, hasTouch: name === 'phone' });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + join(site, 'index.html'));
    await page.waitForFunction(() => (window as any).ariadneViewer?.cy?.nodes('[!stub]').length > 0);
    assert.equal(await page.locator('#count').textContent(), '4 screens');
    const box = await page.locator('#cy').boundingBox();
    assert.ok(box && box.height > 200, `graph has room (${box?.height})`);

    if (name === 'phone') {
      assert.equal(await page.locator('#filters').isVisible(), false);
      await page.click('#toggle-filters');
    }
    // search by label -> panel with screenshot, measures and the not-pressed action
    await page.fill('#search', 'sett');
    await page.press('#search', 'Enter');
    await page.locator('#panel').waitFor({ state: 'visible' });
    assert.match((await page.locator('#panel h2').textContent()) ?? '', /Settings/);
    await page.locator('#panel img.shot').waitFor();
    assert.ok(await page.locator('#panel img.shot').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0));
    assert.match((await page.locator('#panel').textContent()) ?? '', /Delete account/);
    await page.click('#close-panel');

    if (name === 'phone' && !(await page.locator('#filters').isVisible())) await page.click('#toggle-filters');
    await page.fill('#query', 'controls > 100');
    await page.waitForFunction(() => document.getElementById('count')!.textContent === '1 of 4 screens match');
    await page.fill('#query', 'dead ends');
    await page.waitForFunction(() => document.getElementById('count')!.textContent === '1 of 4 screens match');
    await page.fill('#query', 'nonsense here');
    await page.waitForFunction(() => /cannot read/.test(document.getElementById('query-error')!.textContent ?? ''));
    await page.fill('#query', '');

    // role/viewport picker switches snapshot
    const other = name === 'desktop' ? 'phone' : 'desktop';
    const opts = await page.locator('#viewport option').allTextContents();
    await page.selectOption('#viewport', { label: opts.find((o) => o.includes(other))! });
    await page.waitForFunction((o) => (window as any).ariadneViewer.state.snap.viewport.name === o, other);

    for (const [btn, ext] of [['#svg', '.svg'], ['#png', '.png']] as const) {
      const dl = page.waitForEvent('download');
      await page.click(btn);
      const d = await dl;
      assert.ok(d.suggestedFilename().endsWith(ext), d.suggestedFilename());
      const path = await d.path();
      const head = readFileSync(path).subarray(0, 8);
      if (ext === '.png') assert.equal(head.toString('hex'), '89504e470d0a1a0a');
      else assert.match(readFileSync(path, 'utf8'), /<svg[\s\S]*<circle/);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
