// End to end: crawl the fixture app, serve the guide, and walk a person through it in a real browser
// with the client script, including drift (control found another way) and a break (control gone).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { chromium, type Browser, type Page } from 'playwright';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { placement } from '../src/guide.ts';
import { createGuideServer, driftSummary, listen } from '../src/guide-server.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

let fx: Fixture;
let graph: Graph;
let server: Server;
let base: string;
let browser: Browser;
const dir = mkdtempSync(join(tmpdir(), 'ariadne-guide-client-'));
const driftLog = join(dir, 'drift.jsonl');

before(async () => {
  fx = await startFixture();
  const cfg = buildConfig({
    target: 'fixture',
    startUrl: fx.url,
    budget: { maxStates: 20, maxDepth: 2, timeLimitSec: 180, perRouteCap: 6, maxActionsPerState: 30, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir: join(dir, 'runs'),
    guide: { goals: [{ name: 'meet the team', aliases: ['who works here'], goal: { route: 'from=menu' } }] },
  });
  ({ graph } = await crawl({ config: cfg, viewport: 'desktop', log: () => {} }));
  server = createGuideServer({ graphs: [graph], settings: cfg, server: { ...cfg.guide.server, corsOrigins: [new URL(fx.url).origin] }, driftLog });
  base = await listen(server, '127.0.0.1', 0);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (server) await new Promise<void>((r) => server.close(() => r()));
  await fx?.close();
});

/**
 * The snapshot's own viewport (the `desktop` preset, 1440x900). Pages open at it: a step's placement
 * ("top left", "below the fold") and each control's visibility were recorded at that size, so the
 * live page is only comparable at the same one.
 */
const snapshotViewport = () => ({ width: graph.snapshot.viewport.width, height: graph.snapshot.viewport.height });

async function open(path = '/', driver = false): Promise<Page> {
  const page = await browser.newPage({ viewport: snapshotViewport() });
  // tsx compiles with keepNames, so functions passed to page.evaluate call esbuild's __name helper.
  await page.addInitScript('window.__name = (f) => f');
  await page.goto(new URL(path, fx.url).href);
  if (driver) {
    await page.addStyleTag({ url: `${base}/driver.css` });
    await page.addScriptTag({ url: `${base}/driver.js` });
  }
  await page.addScriptTag({ url: `${base}/client.js` });
  return page;
}

/** Starts a walk in the page with hooks that record what happened on window.__log. */
async function start(page: Page, goal: string, extra: Record<string, unknown> = {}): Promise<void> {
  await page.evaluate(({ goal, server, extra }) => {
    const w = window as any;
    w.__log = [];
    return w.AriadneGuide.start(goal, {
      server, settleMs: 50, resolveTimeoutMs: 800, ...extra,
      onStep: (s: any, r: any) => w.__log.push(['step', s.n, r.via]),
      onDrift: (d: any) => w.__log.push(['drift', d.via, d.controlKey]),
      onBreak: (d: any) => w.__log.push(['break', d.controlKey]),
      onDone: () => w.__log.push(['done']),
    });
  }, { goal, server: base, extra });
}

const log = (page: Page) => page.evaluate(() => (window as any).__log as unknown[][]);

test('the crawl mapped the menu route the guide walks', () => {
  assert.ok(graph.states.some((s) => /from=menu/.test(s.route)), graph.states.map((s) => s.route).join(', '));
});

test('built-in highlighter: rings the next control, advances on the person’s click, resumes after a page load', async () => {
  const page = await open('/');
  await start(page, 'who works here', { highlighter: 'builtin' });
  const ring = page.locator('[data-ariadne-guide=ring]');
  const card = page.locator('[data-ariadne-guide=card]');
  await ring.waitFor();
  assert.match(await card.innerText(), /Step 1 of 2[\s\S]*Click “Open menu” button/);
  const rb = (await ring.boundingBox())!;
  const bb = (await page.locator('#menu-btn').boundingBox())!;
  assert.ok(rb.x <= bb.x && rb.y <= bb.y && rb.x + rb.width >= bb.x + bb.width && rb.y + rb.height >= bb.y + bb.height, 'ring surrounds the button');
  // The placement the step states (from the snapshot) is where the button is on the live page.
  assert.deepEqual(snapshotViewport(), { width: 1440, height: 900 });
  const where = placement({ box: bb, visibility: 'visible', inDialog: false }, snapshotViewport());
  assert.equal(where, 'top left');
  assert.ok((await card.innerText()).includes(`Click “Open menu” button (${where})`), await card.innerText());
  assert.equal(await page.locator('#menu').isHidden(), true, 'the guide presses nothing');

  await page.locator('#menu-btn').click();
  await page.waitForFunction(() => (window as any).__log.some((e: unknown[]) => e[0] === 'step' && e[1] === 2));
  assert.match(await card.innerText(), /Step 2 of 2[\s\S]*“Team” menu item/);
  assert.deepEqual(await log(page), [['step', 1, 'key'], ['step', 2, 'key']]);

  await Promise.all([page.waitForURL(/from=menu/), page.getByRole('menuitem', { name: 'Team' }).click()]);
  assert.ok(await page.evaluate(() => sessionStorage.getItem('ariadne-guide')), 'progress survives the page load');
  await page.addScriptTag({ url: `${base}/client.js` });
  await page.evaluate(() => {
    const w = window as any;
    w.__log = [];
    return w.AriadneGuide.resume({ onDone: () => w.__log.push(['done']) });
  });
  assert.deepEqual(await log(page), [['done']]);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('ariadne-guide')), null);
  assert.equal(await page.locator('[data-ariadne-guide]').count(), 0);
  await page.close();
});

test('Driver.js highlighter: popover on the live element, cleared when the walk is done', async () => {
  const page = await open('/', true);
  await start(page, 'open the details');
  const pop = page.locator('.driver-popover');
  await pop.waitFor();
  assert.match(await pop.innerText(), /Show details/);
  assert.equal(await page.locator('.driver-active-element').innerText(), 'Show details');
  await page.getByRole('button', { name: 'Show details' }).click();
  await page.waitForFunction(() => (window as any).__log.some((e: unknown[]) => e[0] === 'done'));
  assert.equal(await page.locator('.driver-popover').count(), 0);
  assert.equal(await page.locator('#dlg').evaluate((d) => (d as HTMLDialogElement).open), true);
  await page.close();
});

test('drift: a renamed control is found by its CSS path, highlighted, and reported', async () => {
  const page = await open('/');
  await page.evaluate(() => { document.getElementById('menu-btn')!.textContent = 'Menu'; });
  await start(page, 'meet the team', { highlighter: 'builtin' });
  await page.locator('[data-ariadne-guide=ring]').waitFor();
  assert.deepEqual((await log(page)).slice(0, 2), [['drift', 'css', 'button|Open menu|0'], ['step', 1, 'css']]);
  await page.waitForTimeout(200);
  assert.ok(driftSummary(driftLog).some((r) => r.controlKey === 'button|Open menu|0' && r.drifts >= 1 && r.vias.css >= 1));
  await page.close();
});

test('break: a missing control re-routes once from here, then stops with a message and reports it', async () => {
  const page = await open('/');
  await page.evaluate(() => document.getElementById('menu-btn')!.remove());
  await start(page, 'meet the team', { highlighter: 'builtin' });
  await page.waitForFunction(() => (window as any).__log.some((e: unknown[]) => e[0] === 'break'));
  assert.match(await page.locator('[data-ariadne-guide=card]').innerText(), /can’t find “Open menu”/);
  assert.equal(await page.locator('[data-ariadne-guide=ring]').isHidden(), true);
  await page.waitForTimeout(200);
  assert.ok(driftSummary(driftLog).some((r) => r.controlKey === 'button|Open menu|0' && r.breaks >= 1));
  await page.close();
});
