import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { CONTRAST_DISABLED_MESSAGE, CONTRAST_ENABLED, ContrastDisabledError, readContrast, runContrast } from '../src/contrast.ts';
import { measure } from '../src/digest.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => { await fx.close(); });

const quiet = () => {};

function cfgFor(outDir: string): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    // The themed pages (test/fixtures/pages/v2-contrast.ts): main planted these on the frozen v1 pages.
    startUrl: `${fx.url}v2/contrast/`,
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
    measure: { flows: [{ name: 'pricing', goal: { route: '^/v2/contrast/pricing$' } }] },
  });
}

// ---------- the pass is disabled until it runs inside the crawl safety layers ----------

test('contrast is disabled: runContrast refuses before any browser, request or file', async () => {
  assert.equal(CONTRAST_ENABLED, false);
  assert.equal(CONTRAST_DISABLED_MESSAGE, 'contrast is disabled until it runs inside the crawl safety layers');
  const out = mkdtempSync(join(tmpdir(), 'ariadne-contrast-'));
  const outFile = join(out, 'contrast.json');
  fx.hits.length = 0;
  await assert.rejects(
    runContrast({ config: cfgFor(out), graph: sampleGraph(), outFile, log: quiet }),
    (e: unknown) => e instanceof ContrastDisabledError && e.message === CONTRAST_DISABLED_MESSAGE,
  );
  assert.equal(fx.hits.length, 0, 'nothing was requested');
  assert.equal(existsSync(outFile), false, 'no report was written');
});

test('contrast is disabled: `ariadne contrast` and `ariadne digest --contrast` refuse with the message', () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-contrast-'));
  const cli = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), ...args], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
  for (const args of [
    ['contrast'],
    ['contrast', '--config', join(REPO, 'configs', 'flayr-signed-out.json'), out],
    ['digest', '--config', join(REPO, 'configs', 'flayr-signed-out.json'), out, '--contrast', join(out, 'contrast.json')],
  ]) {
    const r = cli(...args);
    assert.equal(r.status, 1, `${args.join(' ')}: ${r.stderr}`);
    assert.equal(r.stderr.trim(), CONTRAST_DISABLED_MESSAGE, args.join(' '));
    assert.equal(r.stdout, '', args.join(' '));
  }
  assert.equal(existsSync(join(out, 'contrast.json')), false);
  assert.equal(existsSync(join(out, 'measures.json')), false);
});

// Skipped until the contrast pass is ported onto openProbePage (src/crawl/probe-browser.ts): the
// follow-up to the merge of main into ui-complexity-scoring (design point 5). Until then the pass is
// disabled (CONTRAST_ENABLED in src/contrast.ts), because it would load the target outside the crawl
// safety layers: no robots.txt check, no allowed-origin check, no WebSocket block, no proxy black
// hole. Un-skip it with that port. It was written on main against the v1 pages; in the merge it was
// moved to the themed pages under /v2/contrast/ and has not been run since.
test('contrast pass: per-theme axe audit with boxes and APCA, resumable, safe, joined by measure', { skip: 'contrast is disabled until it runs inside the crawl safety layers (follow-up: port onto openProbePage)' }, async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-contrast-'));
  const cfg = cfgFor(out);
  const { graph, runDir } = await crawl({ config: cfg, viewport: 'desktop', log: quiet });
  const pricing = graph.states.find((s) => s.route === '/v2/contrast/pricing' && s.selectedTabs.includes('Monthly'));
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
  for (const p of ['/v2/contrast/signup-done', '/v2/contrast/checkout']) assert.ok(!fx.hits.some((h) => h.path === p));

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
