// Pixel change per screen in `ariadne diff` (PANT-3584, D19 amendment): src/diff-pixels.ts, docs/diff.md.
// Files only: the fixtures are small lossless WebP images in test/fixtures/pixels/ (see its README).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, DEFAULTS, type DiffPixelsConfig } from '../src/config.ts';
import { diffCommand } from '../src/cli/diff.ts';
import { comparePixels, pixelTargets, type PixelSide } from '../src/diff-pixels.ts';
import { diffHeadline, diffIsNotable, diffMarkdown, diffSnapshots, looksDifferent, type GraphDiff } from '../src/diff.ts';
import type { Graph } from '../src/model.ts';
import { sampleGraph } from './helpers.ts';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'pixels');
const PX: DiffPixelsConfig = { ...DEFAULTS.diff.pixels };
const tmp = mkdtempSync(join(tmpdir(), 'ariadne-diff-pixels-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const A = '0123456789abcdef';
const B = 'fedcba9876543210';
const ID: Record<string, string> = { a: A, b: B };

type Img = 'base' | 'same' | 'button-changed' | 'taller' | 'wider';
const SIZE: Record<Img, [number, number]> = { base: [320, 200], same: [320, 200], 'button-changed': [320, 200], taller: [320, 260], wider: [400, 200] };

/** sampleGraph with signature-shaped state ids, and the given fixture image as each state's screenshot. */
function graph(id: string, images: { a?: Img | null; b?: Img | null }, viewport?: Graph['snapshot']['viewport']): Graph {
  const g = sampleGraph();
  g.snapshot = { ...g.snapshot, id, ...(viewport ? { viewport } : {}) };
  for (const s of g.states) {
    const key = s.id;
    s.id = ID[key];
    if (s.parent) s.parent = ID[s.parent] ?? s.parent;
    const img = images[key as 'a' | 'b'];
    s.screenshot = img ? { path: `screens/${s.id}.webp`, kind: 'full-page', format: 'webp', width: SIZE[img][0], height: SIZE[img][1], scrollX: 0, scrollY: 0 } : null;
  }
  for (const e of g.edges) {
    e.from = ID[e.from] ?? e.from;
    if (e.to) e.to = ID[e.to] ?? e.to;
  }
  return g;
}

/** Writes graph.json and the screenshots of `g` into `<root>/<snapshot id>/`; returns the side. */
function run(root: string, g: Graph, images: { a?: Img | null; b?: Img | null }): PixelSide {
  const dir = join(root, g.snapshot.id);
  mkdirSync(join(dir, 'screens'), { recursive: true });
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(g));
  for (const [key, img] of Object.entries(images)) if (img) copyFileSync(join(FIX, `${img}.webp`), join(dir, 'screens', `${ID[key]}.webp`));
  return { graph: g, runDir: dir };
}

function pair(name: string, old: { a?: Img | null; b?: Img | null }, now: { a?: Img | null; b?: Img | null }, viewport?: Graph['snapshot']['viewport']): [PixelSide, PixelSide] {
  const root = join(tmp, name);
  return [run(root, graph('t-signed-out-desktop-20261201T000000Z', old), old), run(root, graph('t-signed-out-desktop-20261202T000000Z', now, viewport), now)];
}

test('an identical pair gives 0% and writes no diff image', async () => {
  const [a, b] = pair('identical', { a: 'base', b: 'base' }, { a: 'same', b: 'base' });
  const r = await comparePixels(a, b, [A, B], PX);
  assert.equal(r.notComparable, null);
  assert.deepEqual(r.screens.map((s) => [s.id, s.status, s.percent, s.changedPixels, s.diffImage]), [[A, 'same', 0, 0, null], [B, 'same', 0, 0, null]]);
  assert.equal(existsSync(join(b.runDir, 'pixel-diff', `${A}.png`)), false);
});

test('a one-control change is detected, with a private diff image in the new run dir', async () => {
  const [a, b] = pair('one-control', { a: 'base', b: 'base' }, { a: 'button-changed', b: 'same' });
  const r = await comparePixels(a, b, [A, B], PX);
  const changed = r.screens[0];
  assert.equal(changed.id, A);
  assert.equal(changed.status, 'different');
  assert.equal(changed.changedPixels, 101 * 31, 'exactly the 101x31 button');
  assert.equal(changed.percent, 4.892);
  assert.equal(changed.diffImage, `pixel-diff/${A}.png`);
  const file = join(b.runDir, changed.diffImage);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
  assert.equal(r.screens[1].status, 'same');

  // Reported, but never a gate or part of the headline.
  const d: GraphDiff = { ...diffSnapshots({ graph: a.graph }, { graph: b.graph }, DEFAULTS.diff), pixels: r };
  assert.equal(diffIsNotable(d), false);
  assert.equal(diffHeadline(d), 'screens +0 −0; complexity 0 up, 0 down; main flows 0 longer, 0 shorter; new contrast failures 0 on 0 screens');
  assert.deepEqual(looksDifferent(d).map((s) => s.id), [A]);
  const text = diffMarkdown(d);
  assert.match(text, /### Looks different \(1\)/);
  assert.match(text, /4\.892% \(3131 px\)/);
  assert.match(text, new RegExp(`pixel-diff/${A}\\.png`));
  assert.match(text, /Not in the score and not a gate/);
  assert.doesNotMatch(text, /No changes\./);
});

test('a stale diff image from an earlier diff is removed when the screen is now the same', async () => {
  const [a, b] = pair('stale', { a: 'base' }, { a: 'button-changed' });
  await comparePixels(a, b, [A], PX);
  assert.ok(existsSync(join(b.runDir, 'pixel-diff', `${A}.png`)));
  copyFileSync(join(FIX, 'base.webp'), join(b.runDir, 'screens', `${A}.webp`));
  const r = await comparePixels(a, b, [A], PX);
  assert.equal(r.screens[0].status, 'same');
  assert.equal(existsSync(join(b.runDir, 'pixel-diff', `${A}.png`)), false);
});

test('a viewport mismatch is reported as not comparable, never as a change', async () => {
  const mobile = { name: 'mobile', width: 390, height: 844, class: 'mobile' } as Graph['snapshot']['viewport'];
  const [a, b] = pair('viewport', { a: 'base' }, { a: 'button-changed' }, mobile);
  const r = await comparePixels(a, b, [A], PX);
  assert.match(r.notComparable ?? '', /^viewport desktop .* vs mobile 390x844$/);
  assert.deepEqual(r.screens.map((s) => [s.status, s.percent, s.diffImage]), [['not-comparable', null, null]]);
  assert.equal(existsSync(join(b.runDir, 'pixel-diff')), false);
  const d: GraphDiff = { ...diffSnapshots({ graph: a.graph }, { graph: b.graph }, DEFAULTS.diff), pixels: r };
  assert.deepEqual(looksDifferent(d), []);
  assert.match(diffMarkdown(d), /Screenshots not comparable: viewport/);

  // Same viewport name and size, but an image of another width (a config change): that screen alone is not comparable.
  const [c, e] = pair('width', { a: 'base' }, { a: 'wider' });
  const w = await comparePixels(c, e, [A], PX);
  assert.equal(w.notComparable, null);
  assert.deepEqual(w.screens.map((s) => [s.status, s.note]), [['not-comparable', 'image width 320 vs 400 px']]);
});

test('a taller page is resized, a missing image is no-image, another kind of shot is not comparable', async () => {
  const [a, b] = pair('sizes', { a: 'base', b: 'base' }, { a: 'taller', b: null });
  const r = await comparePixels(a, b, [A, B], PX);
  assert.deepEqual(r.screens.map((s) => [s.id, s.status, s.note]), [[A, 'resized', 'height 200 → 260 px'], [B, 'no-image', 'new: no image']]);

  const [c, e] = pair('kind', { a: 'base' }, { a: 'same' });
  e.graph.states.find((s) => s.id === A)!.screenshot!.kind = 'viewport';
  const k = await comparePixels(c, e, [A], PX);
  assert.deepEqual(k.screens.map((s) => [s.status, s.note]), [['not-comparable', 'full-page shot vs viewport shot']]);

  rmSync(join(e.runDir, 'screens', `${A}.webp`));
  e.graph.states.find((s) => s.id === A)!.screenshot!.kind = 'full-page';
  const m = await comparePixels(c, e, [A], PX);
  assert.deepEqual(m.screens.map((s) => [s.status, s.note]), [['no-image', `new: image screens/${A}.webp is missing`]]);
});

test('minPercent: a change below it counts as the same', async () => {
  const [a, b] = pair('min', { a: 'base' }, { a: 'button-changed' });
  const r = await comparePixels(a, b, [A], { ...PX, minPercent: 5 });
  assert.deepEqual(r.screens.map((s) => [s.status, s.percent, s.diffImage]), [['same', 4.892, null]]);
});

test("pixelTargets: 'changed' keeps the listed screens in both snapshots, 'all' every screen in both", () => {
  const a = graph('old', {});
  const b = graph('new', {});
  b.states = b.states.filter((s) => s.id === A);
  assert.deepEqual(pixelTargets(a, b, 'all', []), [A]);
  assert.deepEqual(pixelTargets(a, b, 'changed', [B, A, 'nope']), [A]);
  assert.deepEqual(pixelTargets(a, b, 'changed', []), []);
});

test('diffCommand: diff.json carries the pixel report; --no-pixels and diff.pixels.enabled=false leave it null', async () => {
  const [a, b] = pair('cli', { a: 'base', b: 'base' }, { a: 'button-changed', b: 'base' });
  const cfgFile = join(tmp, 'cli-pixels.json');
  const out = join(tmp, 'cli-pixels-diff.json');
  const md = join(tmp, 'cli-pixels.md');
  const write = (pixels: Partial<DiffPixelsConfig>): void => writeFileSync(cfgFile, JSON.stringify({ target: 't', startUrl: 'https://x.test/', diff: { pixels } }));
  const origErr = console.error;
  const errs: string[] = [];
  console.error = (...x: unknown[]) => void errs.push(x.join(' '));
  try {
    write({ scope: 'all' });
    assert.equal(await diffCommand(['--config', cfgFile, a.runDir, b.runDir, '--out', out, '--md', md, '--fail-on-notable']), 0, 'pixels never gate');
    const d = JSON.parse(readFileSync(out, 'utf8')) as GraphDiff;
    assert.deepEqual(d.pixels?.screens.map((s) => [s.id, s.status]), [[A, 'different'], [B, 'same']]);
    assert.match(readFileSync(md, 'utf8'), /### Looks different \(1\)/);
    assert.ok(errs.some((e) => e.includes('1 screen(s) look different')));

    write({ scope: 'changed' });
    assert.equal(await diffCommand(['--config', cfgFile, a.runDir, b.runDir, '--out', out, '--md', md]), 0);
    assert.deepEqual((JSON.parse(readFileSync(out, 'utf8')) as GraphDiff).pixels?.screens, [], 'no screen moved in score or controls');

    write({ scope: 'all' });
    assert.equal(await diffCommand(['--config', cfgFile, a.runDir, b.runDir, '--out', out, '--md', md, '--no-pixels']), 0);
    assert.equal((JSON.parse(readFileSync(out, 'utf8')) as GraphDiff).pixels, null);

    write({ enabled: false, scope: 'all' });
    assert.equal(await diffCommand(['--config', cfgFile, a.runDir, b.runDir, '--out', out, '--md', md]), 0);
    assert.equal((JSON.parse(readFileSync(out, 'utf8')) as GraphDiff).pixels, null);
  } finally {
    console.error = origErr;
  }
});

test('config: diff.pixels defaults and validation', () => {
  assert.deepEqual(DEFAULTS.diff.pixels, { enabled: true, scope: 'changed', threshold: 0.1, minPercent: 0.05 });
  const base = { target: 't', startUrl: 'https://x.test/' };
  assert.throws(() => buildConfig({ ...base, diff: { pixels: { scope: 'some' } } as never }), /diff\.pixels\.scope must be 'changed' or 'all'/);
  assert.throws(() => buildConfig({ ...base, diff: { pixels: { threshold: 2 } } }), /diff\.pixels\.threshold must be a number from 0 to 1/);
  assert.throws(() => buildConfig({ ...base, diff: { pixels: { minPercent: -1 } } }), /diff\.pixels\.minPercent must be a number from 0 to 100/);
  assert.throws(() => buildConfig({ ...base, diff: { pixels: { masks: [] } } as never }), /diff\.pixels\.masks is not a setting/);
  assert.equal(buildConfig({ ...base, diff: { pixels: { scope: 'all' } } }).diff.pixels.scope, 'all');
});
