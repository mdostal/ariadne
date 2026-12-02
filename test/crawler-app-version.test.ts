// Triage t-044: an app redeploy during a session is detected. The crawler re-reads the app version on
// every page it records from, from the start page every APP_VERSION_CHECK_EVERY_STATES unconfirmed
// states and at session end; queue.appVersionChange 'refuse' ends the session before anything of the
// new build is recorded, 'warn' records where the change happened. The fixture's version signal (its
// app-version meta, fx.appVersion) flips mid-crawl.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { buildConfig, canonicalJson, configHash, type CrawlConfig } from '../src/config.ts';
import { APP_VERSION_CHECK_EVERY_STATES, Crawler, type CrawlOptions } from '../src/crawler.ts';
import type { CheckpointV2 } from '../src/crawl/frontier.ts';
import { memberRefusal } from '../src/crawl/queue.ts';
import type { AppVersionChange, Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { hashedConfigFields } from './helpers.ts';

let fx: Fixture;
const made: string[] = [];
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function out(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-appver-'));
  made.push(d);
  return d;
}

function cfgFor(outDir: string, start: string, policy: 'warn' | 'refuse', over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: `${fx.url}${start}`,
    // A generous time limit: these tests check the version handling, not the crawl's speed on a busy host.
    budget: { maxStates: 40, maxDepth: 4, timeLimitSec: 900, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    queue: { appVersionChange: policy },
    outDir,
    ...over,
  });
}

const cpOf = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;

/** Runs a crawl that flips the fixture's version to fixture-2 when `flip(line)` first says so; the fixture is reset after. */
async function crawlWithFlip(o: Omit<CrawlOptions, 'log'>, flip: (line: string) => boolean): Promise<{ graph: Graph; runDir: string; flippedAt: string; lines: string[] }> {
  let flippedAt = '';
  const lines: string[] = [];
  try {
    const r = await new Crawler({
      ...o,
      log: (m) => {
        lines.push(m);
        if (flippedAt === '' && flip(m)) {
          fx.appVersion = 'fixture-2';
          flippedAt = new Date().toISOString();
        }
      },
    }).run();
    return { ...r, flippedAt, lines };
  } finally {
    fx.appVersion = 'fixture-1';
    fx.appVersionOnlyAt = null;
  }
}

/** True on the line that records the n-th state. */
function nthState(n: number): (line: string) => boolean {
  let k = 0;
  return (line) => /^\s+\+ state /.test(line) && ++k === n;
}

test('t-044 refuse: a redeploy mid-session ends it before the next state is recorded; nothing of the new build is in the graph', async () => {
  const dir = out();
  fx.hits.length = 0;
  const { graph, runDir, flippedAt } = await crawlWithFlip({ config: cfgFor(dir, '', 'refuse'), viewport: 'desktop', mode: 'full', sessionLimitSec: 300 }, nthState(3));
  const s = graph.snapshot;
  assert.ok(flippedAt, 'the version flipped');
  assert.equal(s.status, 'interrupted');
  assert.match(s.stopReason ?? '', /^app version changed during the session \(fixture-1 -> fixture-2, seen on http.*\); queue\.appVersionChange is "refuse"$/);
  // The run queue fails the job with a clear code.
  assert.deepEqual(memberRefusal(s.status, s.stopReason), { code: 'stale-graph', message: s.stopReason });
  // Every page carries the version, so the change was caught on the first new-build page, before it was recorded.
  assert.equal(graph.states.length, 3);
  for (const st of graph.states) assert.ok(st.discoveredAt <= flippedAt, `${st.id} was recorded before the flip`);
  const changes = s.appVersionChanges ?? [];
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.deepEqual({ ...c, detectedAt: '', url: '' }, {
    from: 'fixture-1', to: 'fixture-2', detectedAt: '', session: 1, via: 'page', url: '', confirmedStates: 3, suspectStates: [], action: 'refuse',
  } satisfies AppVersionChange);
  assert.ok(c.detectedAt >= flippedAt);
  // The snapshot keeps its first-run version; the session is not a finished chunk; the head stays queued.
  assert.equal(s.appVersion, 'fixture-1');
  const cp = cpOf(runDir);
  assert.equal(cp.chunk.completed, 0);
  assert.ok(cp.frontier.entries.length > 0);
  assert.ok(cp.graph.snapshot.appVersionChanges?.length === 1, 'the checkpoint carries the change');
  // graph.sqlite stores it in its own column.
  const db = new DatabaseSync(join(runDir, 'graph.sqlite'));
  try {
    const row = db.prepare('SELECT app_version_changes_json FROM snapshots').get() as { app_version_changes_json: string };
    assert.deepEqual(JSON.parse(row.app_version_changes_json), changes);
  } finally {
    db.close();
  }
  // Safety unchanged: only GET requests, no risky target requested.
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
  for (const p of ['/deleted', '/signup-done', '/checkout', '/api/mutate']) assert.ok(!fx.hits.some((h) => h.path === p), `${p} was requested`);
});

test('t-044 warn: the change is recorded where it happened and the crawl goes on, on the new build', async () => {
  const dir = out();
  const { graph, flippedAt } = await crawlWithFlip({ config: cfgFor(dir, '', 'warn'), viewport: 'desktop' }, nthState(3));
  const s = graph.snapshot;
  assert.equal(s.status, 'complete');
  const changes = s.appVersionChanges ?? [];
  assert.equal(changes.length, 1);
  assert.deepEqual([changes[0].from, changes[0].to, changes[0].action, changes[0].via, changes[0].session], ['fixture-1', 'fixture-2', 'warn', 'page', 0]);
  // States [0, 3) were recorded on fixture-1, nothing is ambiguous, and every later state is fixture-2's.
  assert.equal(changes[0].confirmedStates, 3);
  assert.deepEqual(changes[0].suspectStates, []);
  assert.ok(graph.states.length > 3, 'the crawl went on');
  for (const st of graph.states.slice(3)) assert.ok(st.discoveredAt >= flippedAt, `${st.id} came after the flip`);
});

for (const policy of ['refuse', 'warn'] as const) {
  test(`t-044 session end (${policy}): with the version on the start page alone, the states since it was last confirmed are checked once more and marked`, async () => {
    const dir = out();
    fx.appVersionOnlyAt = ['/depth'];
    // /depth: hub, then a and x; the flip comes with x (state 3). No later page carries a version.
    const { graph, runDir } = await crawlWithFlip({ config: cfgFor(dir, 'depth', policy), viewport: 'desktop', mode: 'full', sessionLimitSec: 300 }, nthState(3));
    const s = graph.snapshot;
    const changes = s.appVersionChanges ?? [];
    assert.equal(changes.length, 1, JSON.stringify(changes));
    const c = changes[0];
    assert.deepEqual([c.from, c.to, c.via, c.action, c.url], ['fixture-1', 'fixture-2', 'session-end', policy, `${fx.url}depth`]);
    // The hub was last seen on fixture-1 while the crawler went back to it for "Short way": states
    // [0, 2) are confirmed; x and everything after it carried no version and are marked.
    assert.equal(c.confirmedStates, 2);
    assert.deepEqual(c.suspectStates, graph.states.slice(2).map((st) => st.id));
    assert.deepEqual(graph.states.slice(2).map((st) => st.route), ['/depth/x', '/depth/b', '/depth/c', '/depth/d']);
    const cp = cpOf(runDir);
    if (policy === 'refuse') {
      // The frontier emptied, but the session is not counted: the member may mix builds, and the queue fails it.
      assert.equal(s.status, 'interrupted');
      assert.match(s.stopReason ?? '', /^app version changed during the session \(fixture-1 -> fixture-2, seen at session-end after 6 states; 2 confirmed on fixture-1, 4 unconfirmed\)/);
      assert.equal(memberRefusal(s.status, s.stopReason)?.code, 'stale-graph');
      assert.equal(cp.chunk.completed, 0);
    } else {
      assert.equal(s.status, 'complete');
      assert.equal(cp.chunk.completed, 1);
    }
  });
}

test(`t-044 periodic: ${APP_VERSION_CHECK_EVERY_STATES} states recorded without their build confirmed bring a start-page check`, async () => {
  const dir = out();
  fx.appVersionOnlyAt = ['/v2/atlas/'];
  // The flip comes once the atlas hub is fully explored (the first depth-1 explore): later pages carry no version.
  const { graph } = await crawlWithFlip({ config: cfgFor(dir, 'v2/atlas/', 'refuse'), viewport: 'desktop' }, (l) => /^explore \S+ d1 /.test(l));
  const s = graph.snapshot;
  const c = s.appVersionChanges?.[0];
  assert.ok(c, 'a change was recorded');
  assert.deepEqual([c.from, c.to, c.via, c.action], ['fixture-1', 'fixture-2', 'periodic', 'refuse']);
  // Checked between two explores, once at least that many were unconfirmed; the session ended there.
  assert.ok(c.suspectStates.length >= APP_VERSION_CHECK_EVERY_STATES, `${c.suspectStates.length} suspect states`);
  assert.deepEqual(c.suspectStates, graph.states.slice(c.confirmedStates).map((st) => st.id));
  assert.equal(s.status, 'interrupted');
});

test('t-044: queue settings stay out of configHash, and no other config field was added (hashedConfigFields still mirrors it)', () => {
  const dir = out();
  const sha = (o: unknown): string => createHash('sha256').update(canonicalJson(o)).digest('hex');
  const warn = cfgFor(dir, '', 'warn');
  const refuse = cfgFor(dir, '', 'refuse');
  assert.equal(configHash(warn), configHash(refuse));
  assert.equal(configHash(refuse), sha(hashedConfigFields(refuse)));
});

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** `ariadne crawl` in a child process (its own temp lock; the runs root is the config's outDir). */
function runCli(args: string[]): Promise<{ code: number | null; out: string }> {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_LOCK: join(out(), 'crawl.lock') };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e });
  let text = '';
  child.stdout.on('data', (d) => { text += d; });
  child.stderr.on('data', (d) => { text += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, out: text })));
}

test('t-044 manual resume: the reference is the version the snapshot last recorded on; a redeploy between sessions is refused at the start and the CLI exits non-zero', async () => {
  const dir = out();
  const input = {
    target: 'fixture', startUrl: `${fx.url}depth`, outDir: dir, queue: { appVersionChange: 'refuse' },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
  };
  const cfgPath = join(dir, 'fixture.json');
  writeFileSync(cfgPath, JSON.stringify(input));
  // Session 1, in process: two new states, then the session ends resumably (chunk states 2).
  const first = await new Crawler({ config: buildConfig(input as Parameters<typeof buildConfig>[0]), viewport: 'desktop', mode: 'full', sessionLimitSec: 300, chunkMaxNewStates: 2, log: () => {} }).run();
  assert.equal(first.graph.snapshot.status, 'interrupted');
  assert.match(first.graph.snapshot.stopReason ?? '', /^chunk states 2 /);
  assert.equal(cpOf(first.runDir).appVersion, 'fixture-1', 'the checkpoint records the version the session recorded on');
  const statesBefore = first.graph.states.length;
  // The app is redeployed between the two manual sessions.
  fx.appVersion = 'fixture-2';
  let r: { code: number | null; out: string };
  try {
    r = await runCli(['crawl', '--config', cfgPath, '--resume', first.runDir, '--mode', 'full', '--session-limit', '300']);
  } finally {
    fx.appVersion = 'fixture-1';
  }
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /app version changed during the session \(fixture-1 -> fixture-2, seen at session-start after 2 states; 2 confirmed on fixture-1, 0 unconfirmed\); queue\.appVersionChange is "refuse"/);
  const g = JSON.parse(readFileSync(join(first.runDir, 'graph.json'), 'utf8')) as Graph;
  assert.equal(g.snapshot.status, 'interrupted');
  assert.equal(g.states.length, statesBefore, 'nothing of fixture-2 was recorded');
  assert.deepEqual(g.snapshot.appVersionChanges?.map((c) => [c.from, c.to, c.via, c.action, c.suspectStates.length]), [['fixture-1', 'fixture-2', 'session-start', 'refuse', 0]]);
});

test('t-044 review round 2: an older checkpoint (no appVersion) of a snapshot first run with an --app-version label resumes without a label: the reference is the start page\'s version, never the label', async () => {
  const dir = out();
  const cfg = cfgFor(dir, 'depth', 'refuse');
  // Session 1 names a label; it is the snapshot's appVersion, never a version a page reports.
  const first = await new Crawler({ config: cfg, viewport: 'desktop', mode: 'full', sessionLimitSec: 300, chunkMaxNewStates: 2, appVersion: 'release-7', log: () => {} }).run();
  assert.equal(first.graph.snapshot.status, 'interrupted');
  assert.equal(first.graph.snapshot.appVersion, 'release-7');
  // A checkpoint written before t-044 has no appVersion.
  const file = join(first.runDir, 'checkpoint.json');
  const cp = cpOf(first.runDir) as CheckpointV2 & { appVersion?: string };
  assert.equal(cp.appVersion, 'fixture-1');
  delete cp.appVersion;
  writeFileSync(file, JSON.stringify(cp));
  const keys = Object.keys(JSON.parse(readFileSync(file, 'utf8')) as object);
  assert.deepEqual([keys[0], keys[keys.length - 1]], ['checkpointVersion', 'totals'], 'still a well-formed checkpoint');
  const statesBefore = first.graph.states.length;

  // Session 2 resumes without a label, under refuse. Before the fix the label was the reference, and
  // the start page's fixture-1 read as a redeploy: the session was refused before recording anything.
  const lines: string[] = [];
  const r = await new Crawler({ config: cfg, viewport: 'desktop', mode: 'full', sessionLimitSec: 300, resumeDir: first.runDir, log: (m) => lines.push(m) }).run();
  const s = r.graph.snapshot;
  assert.equal(s.appVersionChanges, undefined, `no change recorded: ${JSON.stringify(s.appVersionChanges)}\n${lines.join('\n')}`);
  assert.doesNotMatch(s.stopReason ?? '', /app version/);
  assert.ok(r.graph.states.length > statesBefore, 'the resume recorded on');
  assert.equal(s.appVersion, 'release-7', 'the snapshot keeps its first-run value');
  // The first start-page reading became the reference, and the checkpoint records it for the next resume.
  assert.equal(cpOf(r.runDir).appVersion, 'fixture-1');
});
