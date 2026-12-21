// createReadApi().loadScreenshot (ui-state-detail): the screenshot route's only reader. It resolves the
// file with screenshotPath() and reads it through openIn (O_NOFOLLOW, descriptor checked), so it refuses
// everything screenshotPath() refuses, plus a symlink swapped in, a missing file and bytes that are not
// the image type the extension names. Spec: .pHive/epics/ui-complexity-scoring/specs/ui-state-detail.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Graph, Screenshot, State } from '../src/model.ts';
import { createReadApi, NotFoundError, type AvailableReadApi } from '../src/read/index.ts';
import { MAX_SCREENSHOT_BYTES, readScreenshotIn, SCREENSHOT_LOOKUP_MAX, screenshotGraphParses, screenshotLookups } from '../src/read/screenshot.ts';
import { writeGraphJson } from '../src/store.ts';
import { sampleGraph } from './helpers.ts';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-read-shot-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const hex = (n: number): string => n.toString(16).padStart(16, '0');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of a png')]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8L'), Buffer.from('rest of a webp')]);

function shot(stateId: string, path = `screens/${stateId}.webp`, format: Screenshot['format'] = 'webp'): Screenshot {
  return { path, kind: 'full-page', format, width: 1280, height: 900, scrollX: 0, scrollY: 0 };
}
function state(id: string, screenshot: Screenshot | null): State {
  return { ...sampleGraph().states[0], id, screenshot };
}
function finished(root: string, id: string, states: State[]): string {
  const g = sampleGraph();
  const graph: Graph = { ...g, snapshot: { ...g.snapshot, id }, states };
  mkdirSync(join(root, id, 'screens'), { recursive: true });
  writeGraphJson(graph, join(root, id, 'graph.json'));
  return join(root, id);
}
const api = (root: string): AvailableReadApi => createReadApi({ runsRoot: root, home: join(root, '..', 'home') });
const isNotFound = (e: unknown): boolean => e instanceof NotFoundError && e.code === 'not-found';

/** A whole second an hour back (utimes keeps it exactly). */
const HOUR_AGO = new Date(Math.floor(Date.now() / 1000) * 1000 - 3_600_000);
/** Puts every file's modification time under `dir` an hour back, so the read library trusts the files' stamps. */
function settleAll(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) utimesSync(join(e.parentPath, e.name), HOUR_AGO, HOUR_AGO);
  }
}
/** Graph parses by the screenshot lookup while `fn` runs. */
function parsesDuring(fn: () => void): number {
  const before = screenshotGraphParses.count;
  fn();
  return screenshotGraphParses.count - before;
}

test('loadScreenshot returns the bytes and media type of a stored WebP or PNG screenshot', () => {
  const root = join(tmp('ok'), 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1))), state(hex(2), shot(hex(2), `screens/${hex(2)}.png`, 'png'))]);
  writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), WEBP);
  writeFileSync(join(dir, 'screens', `${hex(2)}.png`), PNG);
  const webp = api(root).loadScreenshot('snap-a', hex(1));
  assert.equal(webp.contentType, 'image/webp');
  assert.ok(webp.bytes.equals(WEBP));
  const png = api(root).loadScreenshot('snap-a', hex(2));
  assert.equal(png.contentType, 'image/png');
  assert.ok(png.bytes.equals(PNG));
});

test('loadScreenshot refuses every id or file screenshotPath refuses, a symlink, and bytes of the wrong type', () => {
  const base = tmp('bad');
  const root = join(base, 'runs');
  const secret = join(base, 'outside.webp');
  writeFileSync(secret, WEBP);
  const cases: [string, Screenshot | null][] = [
    ['no screenshot', null],
    ['a stored path that leaves the snapshot', shot(hex(2), '../../outside.webp')],
    ['a screens entry that is a symlink to a WebP outside the runs root', shot(hex(3))],
    ['a screens entry that is a symlink to a WebP of the same snapshot', shot(hex(4))],
    ['a stored file that does not exist', shot(hex(5))],
    ['a .webp file holding PNG bytes', shot(hex(6))],
    ['a .png file holding WebP bytes', shot(hex(7), `screens/${hex(7)}.png`, 'png')],
    ['a .webp file holding HTML', shot(hex(8))],
    ['an empty .webp file', shot(hex(9))],
  ];
  const dir = finished(root, 'snap-a', [...cases.map(([, s], i) => state(hex(i + 1), s)), state(hex(100), shot(hex(100)))]);
  writeFileSync(join(dir, 'screens', `${hex(100)}.webp`), WEBP);
  symlinkSync(secret, join(dir, 'screens', `${hex(3)}.webp`));
  symlinkSync(join(dir, 'screens', `${hex(100)}.webp`), join(dir, 'screens', `${hex(4)}.webp`));
  writeFileSync(join(dir, 'screens', `${hex(6)}.webp`), PNG);
  writeFileSync(join(dir, 'screens', `${hex(7)}.png`), WEBP);
  writeFileSync(join(dir, 'screens', `${hex(8)}.webp`), '<script>alert(1)</script>');
  writeFileSync(join(dir, 'screens', `${hex(9)}.webp`), '');
  // perf-screenshot-route: each case is refused on a cold lookup, and again on a warm one (graph.json
  // settled, so the second pass reads the kept lookup and parses nothing).
  settleAll(root);
  for (const pass of ['cold', 'warm']) {
    const parses = screenshotGraphParses.count;
    cases.forEach(([why], i) => {
      assert.throws(() => api(root).loadScreenshot('snap-a', hex(i + 1)), isNotFound, `${why} (${pass})`);
    });
    if (pass === 'warm') assert.equal(screenshotGraphParses.count, parses, 'the warm pass parses nothing');
  }
  // Bad ids.
  const ids: [unknown, unknown][] = [
    ['..', hex(100)], ['../runs/snap-a', hex(100)], [join(root, 'snap-a'), hex(100)], ['nope', hex(100)],
    ['snap-a', '..'], ['snap-a', 'a/../b'], ['snap-a', '000000000000006A'], ['snap-a', '123'], ['snap-a', hex(999)],
    ['snap-a', undefined], [undefined, hex(100)],
  ];
  for (const pass of ['cold', 'warm']) {
    for (const [s, st] of ids) assert.throws(() => api(root).loadScreenshot(s as string, st as string), isNotFound, `${String(s)} / ${String(st)} (${pass})`);
  }
  // The control on the same snapshot.
  assert.ok(api(root).loadScreenshot('snap-a', hex(100)).bytes.equals(WEBP));
});

test('a file swapped for a symlink after screenshotPath() resolved it is refused by the descriptor check', () => {
  const base = tmp('swap');
  const root = join(base, 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1)))]);
  const file = join(dir, 'screens', `${hex(1)}.webp`);
  writeFileSync(file, WEBP);
  const abs = api(root).screenshotPath('snap-a', hex(1));
  const secret = join(base, 'secret.webp');
  writeFileSync(secret, WEBP);
  fs.rmSync(file);
  symlinkSync(secret, file);
  assert.equal(readScreenshotIn(root, abs), null);
  // A path that is not below the root, or that climbs out of it, is refused before any open.
  assert.equal(readScreenshotIn(root, secret), null);
  assert.equal(readScreenshotIn(root, join(root, '..', 'secret.webp')), null);
  assert.equal(readScreenshotIn(root, root), null);
});

test('a screenshot above MAX_SCREENSHOT_BYTES (64 MiB, read with fstat on the opened descriptor) is refused', () => {
  assert.equal(MAX_SCREENSHOT_BYTES, 64 * 1024 * 1024);
  const root = join(tmp('cap'), 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1))), state(hex(2), shot(hex(2))), state(hex(3), shot(hex(3)))]);
  // A sparse file one byte over the cap, with a valid WebP header: refused by size, never read.
  const big = join(dir, 'screens', `${hex(1)}.webp`);
  writeFileSync(big, WEBP);
  truncateSync(big, MAX_SCREENSHOT_BYTES + 1);
  assert.throws(() => api(root).loadScreenshot('snap-a', hex(1)), isNotFound, 'one byte over the cap');
  // Exactly at the cap is served.
  const atCap = join(dir, 'screens', `${hex(2)}.webp`);
  writeFileSync(atCap, WEBP);
  truncateSync(atCap, MAX_SCREENSHOT_BYTES);
  assert.equal(api(root).loadScreenshot('snap-a', hex(2)).bytes.length, MAX_SCREENSHOT_BYTES);
  // The cap is the helper's parameter: a smaller one refuses a small file the same way.
  const small = join(dir, 'screens', `${hex(3)}.webp`);
  writeFileSync(small, WEBP);
  const abs = api(root).screenshotPath('snap-a', hex(3));
  assert.equal(readScreenshotIn(root, abs, WEBP.length - 1), null);
  assert.ok(readScreenshotIn(root, abs, WEBP.length)?.bytes.equals(WEBP));
});

test('a FIFO in place of the screenshot is refused without blocking', () => {
  const root = join(tmp('fifo'), 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1)))]);
  const made = spawnSync('mkfifo', [join(dir, 'screens', `${hex(1)}.webp`)]);
  if (made.status !== 0) return; // no mkfifo on this platform
  assert.throws(() => api(root).loadScreenshot('snap-a', hex(1)), isNotFound);
});

// ---------- perf-screenshot-route (t-038): one graph parse per snapshot ----------
// Spec: .pHive/epics/ui-quality-passes/specs/perf-screenshot-route.feature

test('t-038: two states of one snapshot parse graph.json once; a rewritten graph.json is parsed again and its new stored path served', () => {
  const root = join(tmp('parse'), 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1))), state(hex(2), shot(hex(2))), state(hex(3), shot(hex(3), `screens/${hex(3)}.png`, 'png'))]);
  writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), WEBP);
  writeFileSync(join(dir, 'screens', `${hex(2)}.webp`), WEBP);
  writeFileSync(join(dir, 'screens', `${hex(3)}.png`), PNG);
  writeFileSync(join(dir, 'screens', 'other.png'), PNG);
  settleAll(root);
  const a = api(root);
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(1))), 1, 'the first thumbnail parses the graph');
  assert.equal(parsesDuring(() => {
    assert.ok(a.loadScreenshot('snap-a', hex(2)).bytes.equals(WEBP));
    assert.equal(a.loadScreenshot('snap-a', hex(3)).contentType, 'image/png');
    assert.ok(createReadApi({ runsRoot: root, home: join(root, '..', 'home') }).loadScreenshot('snap-a', hex(1)).bytes.equals(WEBP), 'another reader of the same root');
  }), 0, 'the other states of the snapshot parse nothing');
  // graph.json replaced by an atomic rename: state 1 now points at another file.
  const g = JSON.parse(fs.readFileSync(join(dir, 'graph.json'), 'utf8')) as Graph;
  g.states[0].screenshot = shot(hex(1), 'screens/other.png', 'png');
  writeGraphJson(g, join(dir, 'graph.next.json'));
  settleAll(root);
  renameSync(join(dir, 'graph.next.json'), join(dir, 'graph.json'));
  assert.equal(parsesDuring(() => assert.equal(a.loadScreenshot('snap-a', hex(1)).contentType, 'image/png')), 1, 'parsed again, new path served');
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(1))), 0);
  // Rewritten in place: state 1 has no screenshot any more.
  g.states[0].screenshot = null;
  writeGraphJson(g, join(dir, 'graph.json'));
  assert.throws(() => a.loadScreenshot('snap-a', hex(1)), isNotFound, 'a state with no screenshot');
  // And a state removed from the graph is not found.
  g.states = g.states.slice(1);
  writeGraphJson(g, join(dir, 'graph.json'));
  assert.throws(() => a.loadScreenshot('snap-a', hex(1)), isNotFound, 'a state no longer in the graph');
  assert.ok(a.loadScreenshot('snap-a', hex(2)).bytes.equals(WEBP));
  assert.ok(screenshotLookups.size <= SCREENSHOT_LOOKUP_MAX, 'the lookup is bounded');
});

test('t-038: a graph.json changed less than a second before it was read is parsed again on the next request', () => {
  const root = join(tmp('racy'), 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1)))]);
  writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), WEBP);
  const a = api(root);
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(1))), 1);
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(1))), 1, 'unsettled: never trusted');
  settleAll(root);
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(1))), 1, 'a new stamp');
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(1))), 0, 'settled: the kept lookup stands');
});

test('t-038: a running snapshot (checkpoint.json only) is looked up from its checkpoint, and a new checkpoint is parsed again', () => {
  const root = join(tmp('cp'), 'runs');
  const g = sampleGraph();
  const graph: Graph = { ...g, snapshot: { ...g.snapshot, id: 'snap-r' }, states: [state(hex(1), shot(hex(1)))] };
  mkdirSync(join(root, 'snap-r', 'screens'), { recursive: true });
  writeFileSync(join(root, 'snap-r', 'screens', `${hex(1)}.webp`), WEBP);
  writeFileSync(join(root, 'snap-r', 'screens', `${hex(2)}.webp`), WEBP);
  const cp = join(root, 'snap-r', 'checkpoint.json');
  writeFileSync(cp, JSON.stringify({ graph, queue: [], sigParts: {} }));
  settleAll(root);
  const a = api(root);
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-r', hex(1))), 1);
  assert.throws(() => a.loadScreenshot('snap-r', hex(2)), isNotFound, 'not in the checkpoint yet');
  graph.states = [...graph.states, state(hex(2), shot(hex(2)))];
  writeFileSync(`${cp}.next`, JSON.stringify({ graph, queue: [], sigParts: {} }));
  settleAll(root);
  renameSync(`${cp}.next`, cp);
  assert.equal(parsesDuring(() => assert.ok(a.loadScreenshot('snap-r', hex(2)).bytes.equals(WEBP))), 1, 'the crawl moved on');
  // graph.json written when the crawl stops wins over the checkpoint.
  const done: Graph = { ...graph, states: [state(hex(1), null), state(hex(2), shot(hex(2)))] };
  writeGraphJson(done, join(root, 'snap-r', 'graph.json'));
  assert.throws(() => a.loadScreenshot('snap-r', hex(1)), isNotFound, 'graph.json has no screenshot for state 1');
});

test('[SEC MOD-4] t-038: on a warm lookup a graph.json or screenshot swapped for a symlink is refused, and a symlinked snapshot directory too', () => {
  const base = tmp('warm-link');
  const root = join(base, 'runs');
  const dir = finished(root, 'snap-a', [state(hex(1), shot(hex(1))), state(hex(2), shot(hex(2)))]);
  writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), WEBP);
  writeFileSync(join(dir, 'screens', `${hex(2)}.webp`), WEBP);
  settleAll(root);
  const a = api(root);
  a.loadScreenshot('snap-a', hex(1));
  assert.equal(parsesDuring(() => a.loadScreenshot('snap-a', hex(2))), 0, 'warm');
  // The screenshot itself swapped for a symlink: the stored path is still checked and opened per request.
  const secret = join(base, 'secret.webp');
  writeFileSync(secret, WEBP);
  rmSync(join(dir, 'screens', `${hex(2)}.webp`));
  symlinkSync(secret, join(dir, 'screens', `${hex(2)}.webp`));
  assert.throws(() => a.loadScreenshot('snap-a', hex(2)), isNotFound);
  assert.equal(readScreenshotIn(root, join(dir, 'screens', `${hex(2)}.webp`)), null);
  // graph.json swapped for a symlink to a copy outside the runs root.
  fs.copyFileSync(join(dir, 'graph.json'), join(base, 'graph.json'));
  rmSync(join(dir, 'graph.json'));
  symlinkSync(join(base, 'graph.json'), join(dir, 'graph.json'));
  assert.throws(() => a.loadScreenshot('snap-a', hex(1)), isNotFound, 'a symlinked graph.json');
  // A snapshot directory that is a symlink to the real one.
  symlinkSync(dir, join(root, 'snap-alias'));
  assert.throws(() => a.loadScreenshot('snap-alias', hex(1)), isNotFound, 'an alias directory');
});
