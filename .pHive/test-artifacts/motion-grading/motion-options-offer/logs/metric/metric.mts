// Crawl the local /v2/motion lab as test/motion-offer.test.ts does, run the offer (no checkout), print the metric.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildConfig } from '/pantheon/code/worktrees/ariadne/motion-options-offer/src/config.ts';
import { crawl } from '/pantheon/code/worktrees/ariadne/motion-options-offer/src/crawler.ts';
import { parseMotionCatalogue } from '/pantheon/code/worktrees/ariadne/motion-options-offer/src/motion/catalogue.ts';
import { offerCommand } from '/pantheon/code/worktrees/ariadne/motion-options-offer/src/motion/cli.ts';
import { startFixture } from '/pantheon/code/worktrees/ariadne/motion-options-offer/test/fixtures/server.ts';
const f = '/pantheon/code/worktrees/ariadne/motion-options-offer/test/fixtures/motion-catalogue/catalogue.json';
const cat = parseMotionCatalogue(readFileSync(f, 'utf8'), f);
const home = mkdtempSync(join(tmpdir(), 'offer-metric-'));
process.env.ARIADNE_HOME = home; delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
const fx = await startFixture();
try {
  const config = buildConfig({ target: 'fixture', startUrl: new URL('v2/motion/', fx.url).href, excludeRoutes: ['^/v2/motion/excluded'],
    budget: { maxStates: 30, maxDepth: 1, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false, quality: { facts: false, axe: false }, outDir: join(home, 'lab') });
  const { runDir } = await crawl({ config, viewport: 'desktop', log: () => {} });
  const code = await offerCommand([runDir], { loadCatalogue: () => cat, findCheckout: () => ({ missing: 'no checkout (metric script)' }) });
  const o = JSON.parse(readFileSync(join(runDir, 'motion-offer.json'), 'utf8'));
  const det = o.kinds.filter((k: any) => k.status === 'detected');
  console.log(JSON.stringify({ code, detected: det.map((k: any) => [k.kind, k.options.length, k.from.map((x: any) => x.field + ':' + x.states)]), full: det.filter((k: any) => k.options.length === 10).length, of: det.length, notSeen: o.kinds.filter((k: any) => k.status === 'not-seen').map((k: any) => k.kind), ask: o.kinds.filter((k: any) => k.status === 'ask-the-person').length }, null, 1));
} finally { await fx.close(); rmSync(home, { recursive: true, force: true }); }
