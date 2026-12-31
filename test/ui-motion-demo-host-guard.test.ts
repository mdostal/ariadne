// Story motion-offer-page (AC1, D24): the named guard exception MOTION_DEMO_HOST (test/ui-guard-exceptions.ts). The UI
// motion guard (test/ui-motion-guard.test.ts) stays as it is and walks ui/; the live demos the offer page frames live
// outside ui/, in the demo host. This test keeps that true: the entry names a file outside ui/ that exists, the frame
// assets the host serves are outside ui/ too, no file under ui/ carries or loads the catalogue's code, the host serves
// only the pinned public dist and LICENSE, the embed view, its two frame assets and the private demo files, and the
// app's CSP frames exactly the host's origin.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as exceptions from './ui-guard-exceptions.ts';
import { MOTION_DEMO_HOST, MOTION_EXCEPTIONS } from './ui-guard-exceptions.ts';
import { startDemoHost, type DemoHost } from '../src/motion/demo-host.ts';
import { buildCsp } from '../ui/lib/security-headers.ts';
import { seedPinnedCatalogue, type SeededCatalogue } from './helpers/motion-catalogue-home.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(REPO, 'ui');
const SKIP_DIRS = new Set(['node_modules', '.next', 'test-results', 'playwright-report']);
/** What only the catalogue's own page and code hold: none of it may be written, imported or inlined under ui/. */
const CATALOGUE_MARKS = /motion-kit|options\.css|catalogue\.html|data-cat-/;

let home = '';
let seed: SeededCatalogue;
let host: DemoHost;
before(async () => {
  home = mkdtempSync(join(tmpdir(), 'ariadne-demo-guard-'));
  seed = seedPinnedCatalogue(home);
  host = await startDemoHost({ home, repoRoot: REPO, appPort: 3417 });
});
after(async () => {
  await host.close();
  rmSync(home, { recursive: true, force: true });
});

const status = (path: string): Promise<number> =>
  new Promise((done, fail) => {
    const u = new URL(host.origin);
    const req = request({ host: u.hostname, port: u.port, path, headers: { Host: u.host } }, (res) => {
      res.resume();
      res.on('end', () => done(res.statusCode ?? 0));
    });
    req.on('error', fail);
    req.end();
  });

function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir)) {
    if (SKIP_DIRS.has(e)) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
}

test('MOTION_DEMO_HOST is its own entry with reason D24, not in MOTION_EXCEPTIONS, and names files outside ui/ that exist', () => {
  assert.ok('MOTION_DEMO_HOST' in exceptions);
  assert.match(MOTION_DEMO_HOST.reason, /^D24:/);
  assert.ok(MOTION_DEMO_HOST.reason.length > 20);
  assert.ok(!MOTION_EXCEPTIONS.some((e) => e.file === MOTION_DEMO_HOST.file || MOTION_DEMO_HOST.assets.includes(e.file)));
  for (const f of [MOTION_DEMO_HOST.file, ...MOTION_DEMO_HOST.assets]) {
    assert.ok(existsSync(join(REPO, f)), `${f} exists`);
    assert.ok(relative(UI, join(REPO, f)).startsWith('..'), `${f} is outside ui/`);
  }
});

test('no file under ui/ mentions motion-kit, options.css, catalogue.html or a data-cat- attribute', () => {
  const files: string[] = [];
  walk(UI, files);
  assert.ok(files.length > 50, `walked ${files.length} files`);
  const hits = files.filter((f) => {
    const b = readFileSync(f);
    return !b.includes(0) && CATALOGUE_MARKS.test(b.toString('utf8'));
  }).map((f) => relative(REPO, f));
  assert.deepEqual(hits, []);
  // The motion guard's own walk sees no frame asset: they are not under ui/.
  for (const a of MOTION_DEMO_HOST.assets) assert.ok(!files.includes(join(REPO, a)));
});

test('the host serves the pinned dist and LICENSE, the embed view, its frame assets and the private demo files only', async () => {
  const c = seed.pin.commit;
  for (const p of [`/public/${c}/motion-kit/catalogue/dist/options.css`, `/public/${c}/LICENSE`, `/public/${c}/embed/kit-press`, `/public/${c}/embed/motion-kit.js`, '/host/frame.css', '/host/frame.js']) {
    assert.equal(await status(p), 200, p);
  }
  for (const p of [`/public/${c}/motion-kit/budget.json`, `/public/${c}/README.md`, '/host/demo-host.ts', '/src/motion/demo-host.ts', '/ui/app/motion.css', '/private/dist/index.js', '/']) {
    assert.equal(await status(p), 404, p);
  }
});

test('the app\'s CSP frame-src is exactly the demo host origin', () => {
  const frameSrc = buildCsp('bm9uY2U=').split(';').map((d) => d.trim()).find((d) => d.startsWith('frame-src '));
  assert.equal(frameSrc, `frame-src ${host.origin}`);
});
