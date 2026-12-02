// Quality checks for the guide client's built-in card (src/guide-client/guide.js), view guide-card: the
// Stop control's hit area and focus style, the card inside the viewport at 390 and 320 wide, no
// transition under reduced motion, and an axe scan of the card. The card is shown on a small host page
// that has the controls guideGraph (test/guide-helpers.ts) recorded on its home screen, served on
// 127.0.0.1 with the client bundle the guide server serves; the walk comes from ask(), so no crawl and
// no request leaves this host. A check that fails is allowed only while its known-failure file
// (contract C8, family viewer-guide) says so; see test/known-failures.ts.
import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { relative } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { ask, clientBundle } from '../src/guide-server.ts';
import type { RouteAnswer } from '../src/guide.ts';
import { guideConfig, guideGraph } from './guide-helpers.ts';
import { KnownFailures, type Outcome, type Scheme, type SizeId } from './known-failures.ts';

/** C9 `target_min_px`: the smallest hit area, in CSS pixels, each way. */
const TARGET_MIN_PX = 44;
/** WCAG 2.1 AA and WCAG 2.2 AA (AA includes level A); the same tags as the viewer's scans. */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** C15 sizes used here. */
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  reflow: { viewport: { width: 320, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
} as const satisfies Partial<Record<SizeId, unknown>>;
type Size = keyof typeof SIZES;
const VIEW = 'guide-card';

/** The home screen of guideGraph: its nav links and the two buttons it recorded. */
const HOST_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>App home</title></head>
<body>
<header><nav aria-label="Main"><a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/about">About</a></nav></header>
<main>
  <h1>Welcome</h1>
  <p>A host page for the guide card.</p>
  <button id="open-menu" type="button">Open menu</button>
  <button id="show-details" type="button">Show details</button>
</main>
</body>
</html>
`;

const known = new KnownFailures('viewer-guide');

/** Browser checks are registered through this, so the last test knows whether every one of them ran. */
let planned = 0;
let ran = 0;
function checkTest(name: string, fn: (t: TestContext) => Promise<void>): void {
  planned++;
  test(name, { timeout: 60_000 }, async (t) => {
    ran++;
    await fn(t);
  });
}

let host: Server;
let hostUrl: string;
let browser: Browser;
let answer: RouteAnswer;

before(async () => {
  const r = ask({ graphs: [guideGraph()], settings: guideConfig() }, { goal: 'meet the team', from: '/' });
  assert.ok(r.ok && r.answer.found, 'the snapshot has a route to the team page');
  answer = r.answer;
  assert.equal(answer.steps[0]!.control?.name, 'Open menu');
  const bundle = clientBundle();
  host = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(HOST_PAGE);
    } else if (path === '/client.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(bundle);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((ok) => host.listen(0, '127.0.0.1', ok));
  hostUrl = `http://127.0.0.1:${(host.address() as AddressInfo).port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (host) await new Promise<void>((r) => host.close(() => r()));
});

/**
 * Opens the host page in a fresh context, shows the built-in card for step 1, runs `fn`. With `lost`,
 * the step's control is removed first, so the card shows the longer "can't find" message instead.
 */
async function withCard(size: Size, opts: { scheme?: Scheme; reducedMotion?: 'reduce'; lost?: boolean }, fn: (page: Page) => Promise<void>): Promise<void> {
  const ctx: BrowserContext = await browser.newContext({ ...SIZES[size], colorScheme: opts.scheme ?? 'light', reducedMotion: opts.reducedMotion ?? 'no-preference' });
  try {
    // tsx compiles with keepNames, so functions passed to page.evaluate call esbuild's __name helper.
    await ctx.addInitScript('window.__name = (f) => f');
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(hostUrl);
    await page.addScriptTag({ url: `${hostUrl}client.js` });
    if (opts.lost) await page.evaluate(() => document.getElementById('open-menu')!.remove());
    // No server: the walk is the answer above, and nothing is reported anywhere.
    await page.evaluate(({ a, ms }) => (window as any).AriadneGuide.walk(a, { highlighter: 'builtin', reportDrift: false, persist: false, resolveTimeoutMs: ms }),
      { a: answer, ms: opts.lost ? 300 : 3000 });
    const card = page.locator('[data-ariadne-guide=card]');
    await card.waitFor();
    if (opts.lost) {
      await page.waitForFunction(() => /can’t find/.test(document.querySelector('[data-ariadne-guide=card]')?.textContent ?? ''));
    } else {
      assert.match(await card.innerText(), /Step 1 of 2[\s\S]*Open menu/);
      await page.locator('[data-ariadne-guide=ring]').waitFor();
    }
    // The card is placed on every animation frame and can take a few frames to settle (a centred card
    // narrows as it moves); wait until its box is the same on two frames in a row.
    await page.waitForFunction(() => {
      const r = document.querySelector('[data-ariadne-guide=card]')!.getBoundingClientRect();
      const w = window as any;
      const k = [r.left, r.top, r.width, r.height].join();
      const same = w.__cardBox === k;
      w.__cardBox = k;
      return same;
    }, null, { polling: 'raf', timeout: 10_000 });
    await fn(page);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}

const stop = (page: Page) => page.locator('[data-ariadne-guide=card] button', { hasText: 'Stop' });

/** Notes an expected failure (and its file) in the test's output. */
function note(t: { diagnostic: (m: string) => void }, out: Outcome): void {
  if (out.status === 'expected-failure') t.diagnostic(`expected failure, ${relative(process.cwd(), out.file)}: ${out.message.replace(/\s*\n\s*/g, '; ').slice(0, 400)}`);
}

checkTest(`guide-card: check 2, the Stop control is at least ${TARGET_MIN_PX}x${TARGET_MIN_PX} at phone`, async (t) => {
  await withCard('phone', {}, async (page) => {
    const b = await stop(page).boundingBox();
    assert.ok(b, 'the Stop control is on screen');
    note(t, await known.run({ view: VIEW, check: 'check-2', size: 'phone', scheme: null }, () => {
      assert.ok(b.width >= TARGET_MIN_PX && b.height >= TARGET_MIN_PX, `Stop is ${Math.round(b.width * 10) / 10}x${Math.round(b.height * 10) / 10}, under ${TARGET_MIN_PX}x${TARGET_MIN_PX}`);
    }));
  });
});

checkTest('guide-card: the Stop control shows a visible focus style when reached by keyboard, at phone', async (t) => {
  await withCard('phone', {}, async (page) => {
    const look = () => stop(page).evaluate((b) => {
      const s = getComputedStyle(b);
      return { outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineColor: s.outlineColor, boxShadow: s.boxShadow, borderColor: s.borderColor, background: s.backgroundColor };
    });
    const before = await look();
    let reached = false;
    for (let i = 0; i < 20 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await stop(page).evaluate((b) => document.activeElement === b);
    }
    const focused = await look();
    const visible = reached && await stop(page).evaluate((b) => b.matches(':focus-visible'));
    note(t, await known.run({ view: VIEW, check: 'guide.stop-focus', size: 'phone', scheme: null }, () => {
      assert.ok(reached, 'Tab reaches the Stop control');
      assert.ok(visible, 'the Stop control matches :focus-visible');
      const transparent = (c: string) => /rgba\(.*,\s*0\)$/.test(c) || c === 'transparent';
      const outline = focused.outlineStyle !== 'none' && parseFloat(focused.outlineWidth) >= 1 && !transparent(focused.outlineColor);
      const changed = focused.boxShadow !== before.boxShadow || focused.borderColor !== before.borderColor || focused.background !== before.background;
      assert.ok(outline || changed, `no visible focus style: ${JSON.stringify({ before, focused })}`);
    }));
  });
});

for (const size of Object.keys(SIZES) as Size[]) {
  checkTest(`guide-card: the card lies inside the viewport at ${size} (${SIZES[size].viewport.width} wide)`, async (t) => {
    // Two cards: a step beside its control, and the longer message shown, centred, when the control is gone.
    const boxes: { card: string; left: number; top: number; right: number; bottom: number }[] = [];
    for (const lost of [false, true]) {
      await withCard(size, { lost }, async (page) => {
        const b = await page.locator('[data-ariadne-guide=card]').boundingBox();
        assert.ok(b, 'the card is on screen');
        boxes.push({ card: lost ? 'lost' : 'step', left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height });
      });
    }
    const vp = SIZES[size].viewport;
    t.diagnostic(`card boxes at ${vp.width}x${vp.height}: ${JSON.stringify(boxes.map((x) => ({ ...x, left: Math.round(x.left), top: Math.round(x.top), right: Math.round(x.right), bottom: Math.round(x.bottom) })))}`);
    note(t, await known.run({ view: VIEW, check: 'guide.card-width', size, scheme: null }, () => {
      // Half a pixel of slack each way for sub-pixel layout.
      const out = boxes.filter((x) => x.left < -0.5 || x.top < -0.5 || x.right > vp.width + 0.5 || x.bottom > vp.height + 0.5);
      assert.deepEqual(out, [], `card boxes leave the ${vp.width}x${vp.height} viewport: ${JSON.stringify(out)}`);
    }));
  });
}

checkTest('guide-card: under reduced motion neither the ring nor the card has a transition, at phone', async (t) => {
  await withCard('phone', { reducedMotion: 'reduce' }, async (page) => {
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    const read = await page.evaluate(() => ['ring', 'card'].map((k) => {
      const s = getComputedStyle(document.querySelector(`[data-ariadne-guide=${k}]`)!);
      return { k, property: s.transitionProperty, duration: s.transitionDuration };
    }));
    note(t, await known.run({ view: VIEW, check: 'guide.reduced-motion', size: 'phone', scheme: null }, () => {
      const moving = read.filter((r) => r.duration.split(',').some((d) => parseFloat(d) > 0)).map((r) => `${r.k}: transition ${r.property} ${r.duration}`);
      assert.deepEqual(moving, [], `transitions under reduced motion: ${moving.join('; ')}`);
    }));
  });
});

for (const scheme of ['light', 'dark'] as const) {
  checkTest(`guide-card: axe (WCAG 2.1 AA, 2.2 AA) of the card at phone, ${scheme}`, async (t) => {
    await withCard('phone', { scheme }, async (page) => {
      note(t, await known.run({ view: VIEW, check: 'guide.axe', size: 'phone', scheme }, async () => {
        const r = await new AxeBuilder({ page }).include('[data-ariadne-guide]').withTags(AXE_TAGS).analyze();
        const found = r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
        assert.deepEqual(found, [], `axe violations:\n${found.join('\n')}`);
      }));
    });
  });
}

test('every guide-card known-failure file was used at each size it lists', (t) => {
  // A filtered run (--test-name-pattern) leaves checks out; their files are then not judged here.
  if (ran < planned) return t.skip(`${planned - ran} of ${planned} checks did not run`);
  assert.deepEqual(known.unused([VIEW]), []);
  for (const kf of known.files.values()) if (kf.view === VIEW) assert.equal(kf.fix_story, 'guide-fixes', `${kf.file} names guide-fixes`);
});
