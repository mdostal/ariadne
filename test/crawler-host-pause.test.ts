// Crawl follow-ups, review A-1 and F5: a pause of the whole process (the host's `pantheon-pause on`
// freezes the agents' cgroups; SIGSTOP does the same to one process) is paused time, not crawl time.
// The crawl runs in a child process (test/fixtures/pause-crawl.ts) that the test freezes for PAUSE_MS
// while the child waits on a navigation the fixture holds unanswered. Before the fix, on thaw the
// navigation's own timer fired (a page timeout recorded) and the time budget, smaller than the pause,
// looked spent: the session ended on its time limit. The pause clock's minimum gap is lowered for the
// test (hostPause.minGapMs); production uses HOST_PAUSE_MIN_MS (30 s).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFixture } from './fixtures/server.ts';
import type { CrawlStats } from '../src/model.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAUSE_MS = 25_000;
const TIME_LIMIT_SEC = 15; // smaller than the pause

test('review A-1 and F5: a SIGSTOP of the crawling process during a navigation is paused time: no page timeout, the time budget is not spent by it, and the summaries say so', { timeout: 240_000 }, async (t) => {
  const fx = await startFixture();
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-hostpause-'));
  t.after(async () => {
    await fx.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const input = join(dir, 'input.json');
  writeFileSync(input, JSON.stringify({
    config: {
      target: 'fixture', startUrl: `${fx.url}v2/stuck/`, outDir: join(dir, 'runs'), excludeRoutes: ['^/v2/stuck/freezer$'],
      budget: { maxStates: 10, maxDepth: 3, timeLimitSec: TIME_LIMIT_SEC, perRouteCap: 6, maxActionsPerState: 20, maxSelectOptions: 2 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 5000, maxLoadAvg: 0, loadWaitSec: 1 },
    },
    opts: { hostPause: { minGapMs: 3000, tickMs: 500 }, browserCloseWaitMs: 5000 },
  }));
  const child = spawn(process.execPath, ['--import', 'tsx', resolve(HERE, 'fixtures', 'pause-crawl.ts'), input], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const pid = child.pid!;
  const lines: string[] = [];
  let stderr = '';
  let out = '';
  child.stdout.on('data', (b: Buffer) => {
    out += b.toString();
    let i: number;
    while ((i = out.indexOf('\n')) >= 0) {
      lines.push(out.slice(0, i));
      out = out.slice(i + 1);
    }
  });
  child.stderr.on('data', (b: Buffer) => { stderr += b.toString(); });
  const exited = new Promise<number | null>((r) => child.once('exit', (code) => r(code)));
  // The first load of Calm: the child is waiting on it. Frozen now; the request stays unanswered (the
  // second load of it, after the thaw, is answered).
  let frozenAt = 0;
  let thawedAt = 0;
  fx.onRequest = (hit) => {
    if (frozenAt !== 0 || hit.path !== '/v2/stuck/calm') return;
    frozenAt = Date.now();
    process.kill(pid, 'SIGSTOP');
    setTimeout(() => {
      thawedAt = Date.now();
      process.kill(pid, 'SIGCONT');
    }, PAUSE_MS);
    return 'hold';
  };
  try {
    const code = await exited;
    const text = lines.join('\n');
    assert.equal(code, 0, `${text}\n${stderr}`);
    assert.ok(frozenAt > 0 && thawedAt - frozenAt >= PAUSE_MS - 100, 'the child was frozen');
    const result = JSON.parse(lines.find((l) => l.startsWith('RESULT '))!.slice(7)) as { status: string; stopReason: string | null; stats: CrawlStats; states: string[] };
    // The budget (15 s of crawl time) was not spent by the 25 s pause: the crawl finished.
    assert.equal(result.status, 'complete', `${result.stopReason}\n${text}`);
    assert.ok(result.states.includes('/v2/stuck/calm'), `Calm was recorded after the thaw: ${result.states.join(', ')}`);
    // The navigation in flight was not recorded as a page timeout.
    assert.equal(result.stats.pageTimeouts ?? 0, 0, `${JSON.stringify(result.stats.pageTimeoutLog)}\n${text}`);
    assert.ok((result.stats.hostPausedSec ?? 0) >= 20, `stats.hostPausedSec ${result.stats.hostPausedSec}`);
    assert.ok(result.stats.elapsedSec < TIME_LIMIT_SEC, `crawl time ${result.stats.elapsedSec} s leaves the pause out`);
    // Logged: the pause, and the summary line at the end of the session (review F5).
    assert.ok(lines.some((l) => /^LOG {3}~ the process was paused for (2[0-9]|3[0-9]) s \(no timer ran from \S+ to \S+\): counted as paused time, not crawl time$/.test(l)), text);
    const summary = lines.find((l) => l.startsWith('LOG   captures: '));
    assert.ok(summary, text);
    assert.match(summary!, /^LOG {3}captures: \d+ states: 0 without an image, 0 with a viewport-height image only; 0 page timeouts; paused (2[0-9]|3[0-9]) s this session \(the process itself (2[0-9]|3[0-9]) s\)$/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(pid, 'SIGCONT');
      process.kill(pid, 'SIGKILL');
    }
  }
});
