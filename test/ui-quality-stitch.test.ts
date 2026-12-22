// The full-page image at a touch size (finding VQM-08 of visual-qa-mobile; story integration-fixes-4):
// scripts/ui-quality/stitch.ts and capture.ts stitchLook.
//
// The pure part needs nothing. The live part runs the pinned SimMan on a small local page whose blocks are blue
// for a mouse and red under `(pointer: coarse)`, at the tablet size (768x1024@2,touch), and proves the stitched
// full.png shows the touch rule all the way down while SimMan's own full-page capture shows the mouse colour.
// The SimMan checkout is UIQ_SIMMAN_WT when set, else /pantheon/code/worktrees/simman/pin-<first 7 of the pin>
// (with node_modules and Playwright's browsers); without it the live part is skipped with the reason.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FULL_FILE, FULL_LOOK_STOPS, scenarioFor } from '../scripts/ui-quality/gen-scenarios.ts';
import { stitchLook } from '../scripts/ui-quality/capture.ts';
import { decodePng, encodePng, lookStops, StitchError, stitchFullPage, type Rgba } from '../scripts/ui-quality/stitch.ts';
import { HOST_ROOT, underRoot } from './helpers/host-root.ts';

const REPO = resolve(fileURLToPath(import.meta.url), '..', '..');
assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const DIR = mkdtempSync(join(tmpdir(), 'uiq-stitch-'));
after(() => rmSync(DIR, { recursive: true, force: true }));

/** A solid image of `rows` bands: each band [height, [r, g, b]]. */
function bands(width: number, rows: [number, [number, number, number]][]): Rgba {
  const height = rows.reduce((n, [h]) => n + h, 0);
  const data = Buffer.alloc(width * height * 4);
  let y = 0;
  for (const [h, [r, g, b]] of rows) {
    for (let k = 0; k < h; k++, y++) for (let x = 0; x < width; x++) data.set([r, g, b, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const at = (im: Rgba, x: number, y: number): number[] => [...im.data.subarray((y * im.width + x) * 4, (y * im.width + x) * 4 + 3)];

describe('stitch.ts', () => {
  test('a PNG it writes reads back to the same pixels', () => {
    const im = bands(7, [[3, [1, 2, 3]], [4, [200, 100, 50]]]);
    const back = decodePng(encodePng(im));
    assert.equal(back.width, 7);
    assert.equal(back.height, 7);
    assert.deepEqual(back.data, im.data);
  });

  test('each row comes from the earliest image that shows it: a sticky header at the viewport top is not repeated', () => {
    // A page 30 CSS px tall at scale 1, a 10 px viewport with a 2 px green header stuck at its top; the body is
    // a gradient of grey levels by page row, so every stitched row can be checked against the page.
    const page = (y: number): [number, number, number] => [y * 8, y * 8, y * 8];
    const shot = (top: number): Buffer => encodePng(bands(3, Array.from({ length: 10 }, (_, r) => [1, r < 2 ? [0, 255, 0] : page(top + r)] as [number, [number, number, number]])));
    const tops = [0, 7, 14, 20];
    const out = decodePng(stitchFullPage(tops.map(shot), tops.map((top) => ({ top, scrollHeight: 30, clientHeight: 10 })), 1));
    assert.equal(out.height, 30);
    let green = 0;
    for (let y = 0; y < 30; y++) {
      if (at(out, 1, y)[1] === 255 && at(out, 1, y)[0] === 0) green++;
      else assert.deepEqual(at(out, 1, y), page(y), `row ${y}`);
    }
    assert.equal(green, 2, 'the header shows once, at the top of the page');
  });

  test('a page taller than the stops reach, images of two sizes and a bad scroll report are refused', () => {
    const s = encodePng(bands(2, [[10, [9, 9, 9]]]));
    assert.throws(() => stitchFullPage([s, s], [{ top: 0, scrollHeight: 40, clientHeight: 10 }, { top: 30, scrollHeight: 40, clientHeight: 10 }], 1), StitchError);
    assert.throws(() => stitchFullPage([s, encodePng(bands(3, [[10, [9, 9, 9]]]))], [{ top: 0, scrollHeight: 20, clientHeight: 10 }, { top: 10, scrollHeight: 20, clientHeight: 10 }], 1), StitchError);
    assert.throws(() => lookStops({ look: { scroll: [{ top: 0 }] } }, 1), StitchError);
    assert.throws(() => lookStops({ look: { scroll: [] } }, 1), StitchError);
    assert.equal(lookStops({ look: { scroll: [{ top: 0, scrollHeight: 5, clientHeight: 5 }] } }, 1).length, 1);
  });
});

// ------------------------------------------------------------------------------------------ the live part

const pin = readFileSync(join(REPO, 'scenarios', 'ui-quality', 'simman.pin'), 'utf8').trim();
const WT = process.env.UIQ_SIMMAN_WT ? resolve(process.env.UIQ_SIMMAN_WT) : join(HOST_ROOT, 'code/worktrees/simman', `pin-${pin.slice(0, 7)}`);
const BIN = join(WT, 'bin', 'simman');
const why = !existsSync(BIN) || !existsSync(join(WT, 'node_modules', 'playwright')) ? `no SimMan with node_modules at ${WT}` : !process.env.PLAYWRIGHT_BROWSERS_PATH ? 'PLAYWRIGHT_BROWSERS_PATH is not set (run through scripts/env.sh)' : '';

const MOUSE = [0, 0, 255];
const TOUCH = [255, 0, 0];
const HEADER = [0, 170, 0];
/** Three 1000 px blocks under a 60 px sticky header: blue for a mouse, red under (pointer: coarse) only. */
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body { margin: 0 } header { position: sticky; top: 0; height: 60px; background: rgb(${HEADER.join(',')}) }
.b { height: 1000px; background: rgb(${MOUSE.join(',')}) } @media (pointer: coarse) { .b { background: rgb(${TOUCH.join(',')}) } }
</style></head><body><header></header><div class="b"></div><div class="b"></div><div class="b"></div></body></html>`;
const DEVICE = '768x1024@2,touch';

describe('the tablet full-page image keeps touch emulation (live, pinned SimMan)', { skip: why || false }, () => {
  let server: Server;
  let base = '';

  // Async: the page server answers from this process, so the child must not block its event loop.
  const run = async (name: string, touch: boolean): Promise<{ captures: string; out: Record<string, unknown> }> => {
    const work = join(DIR, name);
    mkdirSync(join(work, 'cwd'), { recursive: true });
    const scenario = join(work, 'scenario.yaml');
    writeFileSync(scenario, JSON.stringify(scenarioFor('probe', 'loaded', 'tablet', '/', touch)));
    const captures = join(work, 'captures');
    const child = spawn(process.execPath, [BIN, 'run', scenario, '--base-url', base, '--device', DEVICE, '--captures', captures, '--json', '--read-only',
      '--allow-origin', new URL(base).origin, '--report', join(work, 'report.json'), '--build-id', pin, '--skip-verify'], {
      cwd: join(work, 'cwd'), timeout: 240_000,
      env: { PATH: process.env.PATH ?? '', HOME: join(work, 'cwd'), TMPDIR: tmpdir(), PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '' },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    const code = await new Promise<number | null>((ok) => child.on('close', (c) => ok(c)));
    assert.equal(code, 0, `simman run exited ${code}: ${stderr.slice(-800)}`);
    const out = JSON.parse(stdout) as Record<string, unknown>;
    assert.equal(out.flowPassed, true);
    return { captures, out };
  };

  test('start the page server', async () => {
    server = createServer((_q, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(PAGE);
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    const a = server.address();
    assert.ok(a !== null && typeof a === 'object');
    base = `http://127.0.0.1:${a.port}`;
  });

  test('the stitched tablet full.png shows the (pointer: coarse) rule on every block, the header once', { timeout: 300_000 }, async () => {
    const { captures, out } = await run('touch', true);
    stitchLook(captures, out, DEVICE);
    const full = decodePng(readFileSync(join(captures, FULL_FILE)));
    assert.equal(full.width, 1536);
    assert.equal(full.height, (60 + 3000) * 2, 'the whole page at scale 2');
    // the middle of each block, the last one well below the first viewport
    for (const y of [600, 2100, 4100, 6000]) assert.deepEqual(at(full, 700, y), TOUCH, `row ${y}: the touch colour`);
    let header = 0;
    for (let y = 0; y < full.height; y++) if (at(full, 700, y).join() === HEADER.join()) header++;
    assert.equal(header, 120, 'the 60 px sticky header shows once');
    assert.equal(FULL_LOOK_STOPS.length, 12);
  });

  test('control: SimMan\'s own full-page capture of the same page shows the mouse colour (why the look is needed)', { timeout: 300_000 }, async () => {
    const { captures } = await run('mouse', false);
    const full = decodePng(readFileSync(join(captures, FULL_FILE)));
    assert.deepEqual(at(full, 10, full.height - 10), MOUSE);
    const vp = decodePng(readFileSync(join(captures, 'viewport-0.png')));
    assert.deepEqual(at(vp, 700, 600), TOUCH, 'the viewport image keeps touch emulation');
  });

  test('stop the page server', async () => {
    await new Promise<void>((ok) => server.close(() => ok()));
  });
});
