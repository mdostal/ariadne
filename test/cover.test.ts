// Dead-click counting (2026-12-22): a click on a control another element covers (an open panel, a
// backdrop) is not pressed and not a failed action (stats.actionsCovered, never actionsFailed); a
// failed action is listed (stats.failedActionLog); the summary lists both and the error screens the
// crawl reached. A wrapper that widens a control's tap area and forwards the tap is pressed through.
// Local pages only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { ANCESTOR_HIT, coveredBy, hitAt } from '../src/crawl/cover.ts';
import { errorScreenWhy, summarize, summaryMarkdown } from '../src/summary.ts';

const PANEL_PAGE = `<!doctype html><html><head><title>Panel page</title>
<style>.tap{position:relative;display:inline-flex}.tap::after{content:'';position:absolute;inset:50% auto auto 50%;min-width:60px;min-height:60px;transform:translate(-50%,-50%)}</style></head><body>
<main><h1>Home</h1>
<span class="tap" onclick="if (event.target === event.currentTarget) this.querySelector('button').click()"><button id="acct" onclick="document.getElementById('menu').hidden=false">Account</button></span>
<ul id="menu" hidden><li><a href="#signed">Signed in as Test</a></li></ul>
<button id="hi" onclick="document.getElementById('out').textContent='hi'">Say hi</button>
<p id="out"></p>
<button id="open" onclick="document.getElementById('panel').style.display='block'">Open panel</button>
<a href="/missing">Old page</a>
</main>
<div id="panel" data-testid="side-panel" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.4)">
  <section style="position:absolute;right:0;top:0;width:200px;height:100%;background:#fff">
    <h2>Progress</h2>
    <button onclick="document.getElementById('panel').style.display='none'">Close panel</button>
  </section>
</div>
</body></html>`;

const MISSING_PAGE = `<!doctype html><html><head><title>404: This page could not be found</title></head><body><main><h1>404</h1><a href="/">Home</a></main></body></html>`;

let server: Server;
let base = '';
let browser: Browser;
const made: string[] = [];

before(async () => {
  server = createServer((req, res) => {
    if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
    if (req.url === '/missing') { res.writeHead(404, { 'content-type': 'text/html' }); res.end(MISSING_PAGE); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PANEL_PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test('coveredBy: null for a control a click reaches (itself, inside it, its label, an ancestor it lets clicks through to); the cover\'s name otherwise', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`
      <button id="plain">Plain</button>
      <button id="inner"><span style="display:inline-block;padding:10px">Inner span</span></button>
      <label id="lab" style="display:inline-block;padding:20px">Accept <input id="box" type="checkbox" style="opacity:0;position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none"></label>
      <div id="wrap" onclick="1"><a id="through" href="#x" style="pointer-events:none">Through</a></div>
      <button id="under" style="position:absolute;left:10px;top:200px">Under</button>
      <div id="cover" role="dialog" class="sheet-backdrop" style="position:absolute;left:0;top:180px;width:300px;height:80px;background:#0003">Progress</div>`);
    assert.equal(await coveredBy((await page.$('#plain'))!), null);
    assert.equal(await coveredBy((await page.$('#inner'))!), null);
    assert.equal(await coveredBy((await page.$('#through'))!), null, 'an ancestor takes clicks the control lets through');
    assert.equal(await hitAt((await page.$('#through'))!), ANCESTOR_HIT, 'and the crawler presses it without the actionability check');
    assert.equal(await hitAt((await page.$('#plain'))!), null);
    const under = await coveredBy((await page.$('#under'))!);
    assert.equal(under, 'div#cover[role=dialog].sheet-backdrop "Progress"');
    // Off screen or without a box: not judged (the click is tried, as before).
    await page.setContent('<button id="gone" style="display:none">Gone</button>');
    assert.equal(await coveredBy((await page.$('#gone'))!), null);
  } finally {
    await page.close();
  }
});

test('errorScreenWhy reads title and headings only', () => {
  assert.equal(errorScreenWhy({ title: '404: This page could not be found', headings: [] }), '404: This page could not be found');
  assert.equal(errorScreenWhy({ title: 'flayr', headings: ['Something went wrong'] }), 'Something went wrong');
  assert.equal(errorScreenWhy({ title: 'Error budgets explained', headings: ['How we handle errors'] }), null);
});

test('a crawl counts a click under an open panel as covered, not failed; the summary lists covers and error screens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-cover-'));
  made.push(dir);
  const config = buildConfig({
    target: 'cover',
    startUrl: `${base}/`,
    budget: { maxStates: 10, maxDepth: 3, timeLimitSec: 120, perRouteCap: 6, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    outDir: join(dir, 'runs'),
  } as Parameters<typeof buildConfig>[0]);
  const lines: string[] = [];
  const { graph } = await crawl({ config, viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  const st = graph.snapshot.stats;
  assert.equal(st.actionsFailed, 0, log);
  assert.ok((st.actionsCovered ?? 0) >= 1, log);
  const cov = st.coveredActionLog ?? [];
  assert.ok(cov.some((c) => /Say hi/.test(c.action) && /data-testid=side-panel/.test(c.coveredBy ?? '')), JSON.stringify(cov));
  assert.match(log, /~ .*Say hi.*covered by .*not a dead click/);
  // A tap-area wrapper drawn over its button (flayr's avatar, 12/22) takes the tap a person makes: pressed.
  assert.ok(graph.edges.some((e) => e.activated && /Account/.test(e.label)), `Account was pressed\n${log}`);
  // The panel-open state's own controls were pressed: the panel closes again.
  assert.ok(graph.edges.some((e) => e.activated && /Close panel/.test(e.label)), 'Close panel was pressed');
  const m = summarize(graph);
  assert.equal(m.errorScreens.length, 1, JSON.stringify(m.errorScreens));
  assert.equal(m.errorScreens[0].route, '/missing');
  const md = summaryMarkdown(graph);
  assert.match(md, /Actions not pressed: another element covered the control \(not dead clicks\) \| [1-9]/);
  assert.match(md, /### Covered, not pressed/);
  assert.match(md, /### Error screens \(1\)/);
});
