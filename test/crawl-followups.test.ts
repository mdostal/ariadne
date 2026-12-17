// Crawl follow-ups, the parts with no browser: the host-pause clock (review A-1), the capture summary
// (review F5) and what a state's image is (review F7). The crawl-level tests are in
// test/crawler-host-pause.test.ts (A-1, F5) and test/crawler-timeouts.test.ts (t-042, F7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HostPauseClock } from '../src/crawl/host-pause.ts';
import { screenshotKind, VIEWPORT_SHOT_NOTE_PREFIX } from '../src/crawl/screenshot.ts';
import { captureSummary } from '../src/crawler.ts';
import type { Graph } from '../src/model.ts';

/** Fake clocks: mono and wall in ms, cpu in ms of process time. */
function clocks() {
  const t = { mono: 1_000, wall: 1_700_000_000_000, cpu: 50 };
  return { t, opts: { mono: () => t.mono, wall: () => t.wall, cpuMs: () => t.cpu } };
}

test('review A-1: HostPauseClock takes a late timer with both clocks in step and no CPU as a pause, and nothing else', () => {
  const { t, opts } = clocks();
  const seen: [number, number, number][] = [];
  const c = new HostPauseClock({ ...opts, tickMs: 1000, minGapMs: 30_000, onPause: (ms, from, to) => seen.push([ms, from, to]) });
  // Ordinary ticks: nothing.
  for (let i = 0; i < 5; i++) {
    t.mono += 1000; t.wall += 1000; t.cpu += 30;
    assert.equal(c.check(), 0);
  }
  // A 44-minute freeze (pantheon-pause, SIGSTOP): both clocks move 2,640 s, the process used no CPU.
  const from = t.wall;
  t.mono += 2_640_000; t.wall += 2_640_000; t.cpu += 2;
  assert.equal(c.check(), 2_639_000, 'the gap less the tick that was due anyway');
  assert.deepEqual(seen, [[2_639_000, from, t.wall]]);
  assert.equal(c.pausedMs, 2_639_000);
  // A busy event loop (a long synchronous write): late, clocks in step, but the CPU ran all along.
  t.mono += 40_000; t.wall += 40_000; t.cpu += 39_000;
  assert.equal(c.check(), 0, 'busy, not paused');
  // A wall-clock jump (NTP) or a suspend that stops the monotonic clock: the clocks disagree.
  t.mono += 31_000; t.wall += 3_600_000; t.cpu += 1;
  assert.equal(c.check(), 0, 'wall clock jumped');
  t.mono += 1000; t.wall += 1000;
  c.check();
  t.mono += 120_000; t.wall += 1000; t.cpu += 1;
  assert.equal(c.check(), 0, 'monotonic only');
  // Shorter than minGapMs: a slow disk, a busy host. Never a pause.
  t.mono += 29_000; t.wall += 29_000; t.cpu += 1;
  assert.equal(c.check(), 0);
  // reset(): a wait the caller accounts for itself is not judged.
  t.mono += 60_000; t.wall += 60_000; t.cpu += 1;
  c.reset();
  assert.equal(c.check(), 0);
  assert.equal(seen.length, 1);
  assert.equal(c.pausedMs, 2_639_000);
});

test('review A-1: minGapMs is never below two ticks; the clock\'s own timer is unref\'d and stops', () => {
  const { t, opts } = clocks();
  const c = new HostPauseClock({ ...opts, tickMs: 1000, minGapMs: 10 });
  t.mono += 1500; t.wall += 1500;
  assert.equal(c.check(), 0, 'a gap under 2 ticks is no pause, whatever minGapMs says');
  t.mono += 2500; t.wall += 2500;
  assert.equal(c.check(), 1500);
  const real = new HostPauseClock({ tickMs: 50 });
  real.start();
  real.start(); // idempotent
  real.stop();
  real.stop();
});

const shot = (kind: 'full-page' | 'viewport') => ({ path: 'screens/x.png', kind, format: 'png' as const, width: 1440, height: 900, scrollX: 0, scrollY: 0 });

test('review F7: a viewport-height shot is labelled viewport; an old snapshot\'s viewport-height shot labelled full-page is read as viewport, from its note', () => {
  assert.equal(screenshotKind({ screenshot: shot('full-page') }), 'full-page');
  assert.equal(screenshotKind({ screenshot: shot('viewport'), screenshotNote: `${VIEWPORT_SHOT_NOTE_PREFIX} in a fresh page: the full-page shot did not finish within 30 s` }), 'viewport');
  // Written before the label: kind 'full-page', the note says what it is. Read as such, never rewritten.
  const old = { screenshot: shot('full-page'), screenshotNote: 'shot at viewport height in a fresh page: the full-page shot did not finish within 30 s' };
  assert.equal(screenshotKind(old), 'viewport');
  assert.equal(old.screenshot.kind, 'full-page');
  assert.equal(screenshotKind({ screenshot: null, screenshotNote: 'no image: the capture failed' }), null);
  assert.equal(screenshotKind({ screenshot: undefined }), null);
  assert.equal(VIEWPORT_SHOT_NOTE_PREFIX, 'shot at viewport height');
});

test('review F5: the capture summary counts states without an image, with a viewport-height image only, page timeouts and paused time', () => {
  const g = {
    snapshot: { stats: { pageTimeouts: 3 } },
    states: [
      { screenshot: shot('full-page') },
      { screenshot: shot('viewport'), screenshotNote: 'shot at viewport height in a fresh page: ...' },
      { screenshot: shot('full-page'), screenshotNote: 'shot at viewport height in a fresh page: ... (an old label)' },
      { screenshot: null, screenshotNote: 'no image: ...' },
    ],
  } as unknown as Pick<Graph, 'states' | 'snapshot'>;
  assert.equal(captureSummary(g, { screenshots: true, pausedSec: 12.4 }), '4 states: 1 without an image, 2 with a viewport-height image only; 3 page timeouts; paused 12 s this session');
  assert.equal(captureSummary(g, { screenshots: true, pausedSec: 130, hostPausedSec: 120 }), '4 states: 1 without an image, 2 with a viewport-height image only; 3 page timeouts; paused 130 s this session (the process itself 120 s)');
  assert.equal(captureSummary(g, { screenshots: false, pausedSec: null }), '4 states: screenshots off; 3 page timeouts; paused time unknown');
  const one = { snapshot: { stats: { pageTimeouts: 1, hostPausedSec: 44 } }, states: [{ screenshot: null }] } as unknown as Pick<Graph, 'states' | 'snapshot'>;
  assert.equal(captureSummary(one, { screenshots: true, pausedSec: 0 }), '1 state: 1 without an image, 0 with a viewport-height image only; 1 page timeout; paused 0 s this session (the process itself 44 s over all sessions)');
});
