// createReadApi().loadScreenshot (ui-state-detail): the screenshot route's only reader. It resolves the
// file with screenshotPath() and reads it through openIn (O_NOFOLLOW, descriptor checked), so it refuses
// everything screenshotPath() refuses, plus a symlink swapped in, a missing file and bytes that are not
// the image type the extension names. Spec: .pHive/epics/ui-complexity-scoring/specs/ui-state-detail.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Graph, Screenshot, State } from '../src/model.ts';
import { createReadApi, NotFoundError, type AvailableReadApi } from '../src/read/index.ts';
import { MAX_SCREENSHOT_BYTES, readScreenshotIn } from '../src/read/screenshot.ts';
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
  cases.forEach(([why], i) => {
    assert.throws(() => api(root).loadScreenshot('snap-a', hex(i + 1)), isNotFound, why);
  });
  // Bad ids.
  const ids: [unknown, unknown][] = [
    ['..', hex(100)], ['../runs/snap-a', hex(100)], [join(root, 'snap-a'), hex(100)], ['nope', hex(100)],
    ['snap-a', '..'], ['snap-a', 'a/../b'], ['snap-a', '000000000000006A'], ['snap-a', '123'], ['snap-a', hex(999)],
    ['snap-a', undefined], [undefined, hex(100)],
  ];
  for (const [s, st] of ids) assert.throws(() => api(root).loadScreenshot(s as string, st as string), isNotFound, `${String(s)} / ${String(st)}`);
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
