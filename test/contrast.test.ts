import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { readContrast, runContrast } from '../src/contrast.ts';
import { measure } from '../src/measure.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => { await fx.close(); });

const quiet = () => {};

function cfgFor(outDir: string): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: fx.url,
    budget: { maxStates: 8, maxDepth: 1, timeLimitSec: 120, perRouteCap: 3, maxActionsPerState: 12, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
    contrast: {
      themes: [
        { name: 'light', localStorage: { theme: 'light' }, colorScheme: 'light', expectHtmlClass: 'light' },
        { name: 'dark', localStorage: { theme: 'dark' }, colorScheme: 'dark', expectHtmlClass: 'dark' },
        // The app never sets this class: every state must come back theme-not-applied, not a false "ok".
        { name: 'sepia', localStorage: { theme: 'light' }, expectHtmlClass: 'sepia' },
      ],
      maxStates: 4,
    },
    measure: { flows: [{ name: 'pricing', goal: { route: '^/pricing$' } }] },
  });
}

test('contrast pass: per-theme axe audit with boxes and APCA, resumable, safe, joined by measure', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-contrast-'));
  const cfg = cfgFor(out);
  const { graph, runDir } = await crawl({ config: cfg, viewport: 'desktop', log: quiet });
  const pricing = graph.states.find((s) => s.route === '/pricing' && s.selectedTabs.includes('Monthly'));
  assert.ok(pricing, 'pricing state crawled');
  const home = graph.states.find((s) => s.depth === 0)!;
  assert.ok(home.controls.some((c) => c.name === 'Email' && c.required), 'required field recorded');
  assert.ok((home.wordCount ?? 0) > 5 && (home.sectionCount ?? 0) >= 1, 'words and sections recorded');

  fx.hits.length = 0;
  const outFile = join(runDir, 'contrast.json');
  const r = await runContrast({ config: cfg, graph, outFile, log: quiet });
  assert.ok(r.finishedAt);
  assert.deepEqual(r.themes, ['light', 'dark', 'sepia']);
  const light = r.states[pricing.id].light;
  const dark = r.states[pricing.id].dark;
  assert.equal(light.status, 'ok', light.error ?? '');
  assert.ok(light.failures >= 1, 'fine print fails in light');
  const fine = light.nodes.find((n) => n.html.includes('fine'))!;
  assert.ok(fine, `fine print node in ${light.nodes.map((n) => n.html)}`);
  assert.equal(fine.fg, '#aaaaaa');
  assert.equal(fine.bg, '#ffffff');
  assert.ok(fine.ratio! < 4.5 && fine.required === 4.5);
  assert.ok(fine.apca !== null && fine.apca > 0 && fine.apca < 60);
  assert.ok(fine.box && fine.box.width > 0 && fine.box.height > 0);
  assert.equal(dark.status, 'ok', dark.error ?? '');
  assert.equal(dark.nodes.filter((n) => n.html.includes('fine')).length, 0, 'fine print passes in dark');
  for (const res of Object.values(r.states)) assert.equal(res.sepia.status, 'theme-not-applied');
  assert.equal(Object.keys(r.states).length, 4, 'contrast.maxStates honoured');
  assert.ok(fx.hits.every((h) => h.method === 'GET'), 'contrast pass only sends GETs');
  for (const p of ['/deleted', '/signup-done', '/checkout']) assert.ok(!fx.hits.some((h) => h.path === p));

  // Resume: everything done, so a second run revisits nothing.
  fx.hits.length = 0;
  await runContrast({ config: cfg, graph, outFile, log: quiet });
  assert.equal(fx.hits.length, 0);

  const m = measure(graph, cfg.measure, readContrast(outFile));
  const pm = m.screens.find((s) => s.stateId === pricing.id)!;
  assert.equal(pm.contrast.light, light.failures);
  assert.equal(pm.contrast.sepia, null);
  assert.ok(pm.terms.some((t) => t.measure === 'contrastFailures'));
  assert.equal(m.flows[0].found, true);
  assert.equal(m.flows[0].steps, 1);
});
