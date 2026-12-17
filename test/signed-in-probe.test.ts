// Round-2 review N6: the probe browser (the contrast pass, breakpoint detection) has neither the live
// Clerk guard nor the WebSocket relay, so it refuses a signed-in config (role.signIn or a storageState)
// before any browser starts; a signed-in crawl set lists its viewports instead of `auto`.
// Round-2 review N12: a signed-in run's runs root is 0700.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, ConfigError, signedInProbeRefusal, type CrawlConfig } from '../src/config.ts';
import { runContrast } from '../src/contrast.ts';
import { detectBreakpoints } from '../src/crawl/breakpoints.ts';
import { runCrawlSet, type CrawlSetDeps } from '../src/crawl/crawl-set.ts';
import type { openProbePage } from '../src/crawl/probe-browser.ts';
import { crawlRunsRoot } from '../src/paths.ts';
import { sampleGraph } from './helpers.ts';

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});
function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-sip-'));
  made.push(d);
  return d;
}

const START = 'http://127.0.0.1:9/home';
function cfgOf(role: Record<string, unknown>, outDir = tmp()): CrawlConfig {
  return buildConfig({
    target: 'clerk-app', startUrl: START, outDir,
    role: { name: 'trial', storageState: null, ...role },
    contrast: { themes: [{ name: 'light', localStorage: {}, colorScheme: 'light' }] },
  } as Parameters<typeof buildConfig>[0]);
}
const SIGN_IN = { storageState: '/srv/ariadne/x/auth/trial.json', signIn: { email: 'a+clerk_test@x.test', allowedOrigins: ['http://127.0.0.1:9'] } };
const STATE_ONLY = { storageState: '/srv/ariadne/x/auth/trial.json' };

/** A probe opener that must never be called. */
function noProbe(): { calls: number; open: typeof openProbePage } {
  const o = { calls: 0, open: (async () => { o.calls++; throw new Error('the probe must not open'); }) as unknown as typeof openProbePage };
  return o;
}

test('signedInProbeRefusal: role.signIn or a storageState, never a signed-out role', () => {
  assert.match(signedInProbeRefusal(cfgOf(SIGN_IN), 'X', 'Y')!, /^X refuses a signed-in config \(role trial has role\.signIn\).*no live Clerk guard.*Y$/);
  assert.match(signedInProbeRefusal(cfgOf(STATE_ONLY), 'X', 'Y')!, /has a storageState/);
  assert.equal(signedInProbeRefusal(cfgOf({}), 'X', 'Y'), null);
});

test('the contrast pass refuses a signed-in config before any probe opens; a signed-out one runs', async () => {
  for (const role of [SIGN_IN, STATE_ONLY]) {
    const p = noProbe();
    const g = sampleGraph();
    await assert.rejects(
      runContrast({ config: cfgOf(role), graph: g, outFile: join(tmp(), 'contrast.json'), log: () => {}, openProbe: p.open }),
      (e: unknown) => e instanceof ConfigError && /^The contrast pass refuses a signed-in config .*Run it with a signed-out config/.test(e.message),
    );
    assert.equal(p.calls, 0);
  }
  // Signed out: the pass is not refused (the sample graph's states are only recorded as skipped).
  const r = await runContrast({ config: cfgOf({}), graph: sampleGraph(), outFile: join(tmp(), 'contrast.json'), log: () => {}, openProbe: noProbe().open });
  assert.ok(r.finishedAt);
});

test('breakpoint detection refuses a signed-in config before any probe opens, and says to list the viewports', async () => {
  for (const role of [SIGN_IN, STATE_ONLY]) {
    const p = noProbe();
    await assert.rejects(detectBreakpoints(START, cfgOf(role), { openProbe: p.open, log: () => {} }),
      (e: unknown) => e instanceof ConfigError && /^Breakpoint detection refuses a signed-in config.*List the viewports explicitly instead of auto/.test(e.message));
    assert.equal(p.calls, 0);
  }
});

test('a signed-in crawl set with `auto` viewports is refused before the lock and detection; with listed viewports it is not', async () => {
  let acquired = 0;
  let detected = 0;
  const deps: Partial<CrawlSetDeps> = {
    acquireLockHandle: () => { acquired++; throw new Error('stop here: the lock'); },
    detectBreakpoints: async () => { detected++; throw new Error('no detection'); },
    crawl: async () => { throw new Error('no member may run'); },
  };
  const opts = (config: CrawlConfig, viewports: string[]) => ({ config, viewports, mode: 'bounded' as const, flowsFirst: false, resumeSetId: null, member: null, sessionLimitSec: null, totals: { states: null, timeSec: null }, log: () => {} }) as Parameters<typeof runCrawlSet>[0];
  await assert.rejects(runCrawlSet(opts(cfgOf(SIGN_IN), ['auto']), deps), (e: unknown) => e instanceof ConfigError && /"auto" viewports \(breakpoint detection\) refuses a signed-in config/.test(e.message));
  assert.deepEqual([acquired, detected], [0, 0]);
  // Listed viewports pass the plan and reach the lock (stopped there by the fake).
  await assert.rejects(runCrawlSet(opts(cfgOf(SIGN_IN), ['desktop', 'tablet', 'mobile']), deps), /stop here: the lock/);
  assert.deepEqual([acquired, detected], [1, 0]);
});

test('round-2 review N12: a signed-in run\'s runs root is made 0700 (an existing 0755 one of ours narrowed); a signed-out run leaves it', () => {
  const root = join(tmp(), 'live-runs');
  mkdirSync(root, { mode: 0o755 });
  statSync(root); // exists
  crawlRunsRoot(cfgOf({}, root));
  assert.equal(statSync(root).mode & 0o777, 0o755, 'signed out: as it was');
  crawlRunsRoot(cfgOf(SIGN_IN, root));
  assert.equal(statSync(root).mode & 0o777, 0o700);
  const fresh = join(tmp(), 'new', 'runs');
  crawlRunsRoot(cfgOf(STATE_ONLY, fresh));
  assert.equal(statSync(fresh).mode & 0o777, 0o700);
});
