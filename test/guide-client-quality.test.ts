// Quality checks for the guide client's built-in card (src/guide-client/guide.js), view guide-card:
// checks 2 and 3 inside the card (the same checks as on the route views, at the sizes the scorecard's
// gate asks for; see test/size-checks.ts), the Stop control's focus style, the card inside the viewport at 390 and 320 wide, no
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
import { KnownFailures, type CheckRun, type Outcome, type Scheme, type SizeId } from './known-failures.ts';
import { probe } from '../ui/e2e/mobile/geometry-probe.ts';
import { c9, contextSize, gateSizeChecks, runSizeCheck, sizeCheckSizes } from './size-checks.ts';

/** WCAG 2.1 AA and WCAG 2.2 AA (AA includes level A); the same tags as the viewer's scans. */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Where the card must lie inside the viewport (criterion 5: 390 and 320 wide). */
const CARD_WIDTH_SIZES: readonly SizeId[] = ['phone', 'reflow'];
const VIEW = 'guide-card';
/** The built-in card: checks 2 and 3 measure inside it, not the host page around it. */
const CARD = '[data-ariadne-guide=card]';

/**
 * The home screen of guideGraph: its nav links and the two buttons it recorded. `/reset` serves the
 * same page with a common host-page reset, `:focus { outline: none }`, so the card cannot lean on the
 * browser's default focus ring.
 *
 * This page stands in for the sandbox's guide host page (the fixture app's home, which
 * sandbox-viewer-guide serves at guide_host_url) and mirrors it, including the device-width viewport meta
 * the sandbox adds when the page has none (commit 4a8ab68, planner decision 28 point 3): without it a
 * touch browser lays the page out 980px wide and draws the card at 0.4 scale. guide-fixes keeps the two
 * aligned: a change to the sandbox host page that moves the card belongs here too.
 */
const hostPage = (head = '') => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>App home</title>${head}</head>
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

/**
 * Registers a browser check and plans the known-failure runs it makes, so stale files are judged
 * against the plan whatever subset of the tests a run selects.
 */
function checkTest(name: string, runs: Omit<CheckRun, 'family'>[], fn: (t: TestContext) => Promise<void>): void {
  for (const r of runs) known.plan(r);
  test(name, { timeout: 60_000 }, fn);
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
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(hostPage());
    } else if (path === '/reset') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(hostPage('<style>:focus { outline: none; }</style>'));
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

// Runs before the first test that runs, whatever --test-name-pattern selects: a known-failure file (or
// a size it lists) that no planned check covers fails the whole file. node:test can start a root hook
// while the module is still registering tests, so it waits one turn of the event loop for the plan.
before(async () => {
  await new Promise((r) => setImmediate(r));
  assertFilesPlanned();
});

function assertFilesPlanned(): void {
  assert.deepEqual(known.unplanned([VIEW]), [], 'stale known-failure files');
  for (const kf of known.files.values()) if (kf.view === VIEW) assert.equal(kf.fix_story, 'guide-fixes', `${kf.file} names guide-fixes`);
}

after(async () => {
  await browser?.close();
  if (host) await new Promise<void>((r) => host.close(() => r()));
});

/**
 * Opens the host page in a fresh context, shows the built-in card for step 1, runs `fn`. With `lost`,
 * the step's control is removed first, so the card shows the longer "can't find" message instead; with
 * `reset`, the host page removes focus outlines. Fails on any page error and on any request that would
 * leave this host: only file:, data:, blob: and http://127.0.0.1 are let through.
 */
async function withCard(size: SizeId, opts: { scheme?: Scheme; reducedMotion?: 'reduce'; lost?: boolean; reset?: boolean; at?: 'left' | 'right' }, fn: (page: Page) => Promise<void>): Promise<void> {
  const ctx: BrowserContext = await browser.newContext({ ...contextSize(size), colorScheme: opts.scheme ?? 'light', reducedMotion: opts.reducedMotion ?? 'no-preference' });
  try {
    const blocked: string[] = [];
    await ctx.route(() => true, (route) => {
      const url = new URL(route.request().url());
      const local = ['file:', 'data:', 'blob:'].includes(url.protocol) || (url.protocol === 'http:' && url.hostname === '127.0.0.1');
      if (local) return route.fallback();
      blocked.push(url.href);
      return route.abort('blockedbyclient');
    });
    // tsx compiles with keepNames, so functions passed to page.evaluate call esbuild's __name helper.
    await ctx.addInitScript('window.__name = (f) => f');
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(opts.reset ? `${hostUrl}reset` : hostUrl);
    await page.addScriptTag({ url: `${hostUrl}client.js` });
    if (opts.lost) await page.evaluate(() => document.getElementById('open-menu')!.remove());
    // The step's control pinned to the left or the right edge of the page.
    if (opts.at) await page.evaluate((at) => { document.getElementById('open-menu')!.style.cssText = `position:absolute;top:120px;${at}:0`; }, opts.at);
    // No server: the walk is the answer above, and nothing is reported anywhere.
    // onStop records each reason in window.__stops.
    await page.evaluate(({ a, ms }) => (window as any).AriadneGuide.walk(a, { highlighter: 'builtin', reportDrift: false, persist: false, resolveTimeoutMs: ms,
      onStop: (why: string) => { const w = window as any; (w.__stops ||= []).push(why); } }),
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
    assert.deepEqual(blocked, [], 'requests that would leave this host');
  } finally {
    await ctx.close();
  }
}

const stop = (page: Page) => page.locator('[data-ariadne-guide=card] button', { hasText: 'Stop' });

/** Notes an expected failure (and its file) in the test's output. */
function note(t: { diagnostic: (m: string) => void }, out: Outcome): void {
  if (out.status === 'expected-failure') t.diagnostic(`expected failure, ${relative(process.cwd(), out.file)}: ${out.message.replace(/\s*\n\s*/g, '; ').slice(0, 400)}`);
}

for (const size of sizeCheckSizes(VIEW, 2)) {
  const run = { view: VIEW, check: 'check-2', size, scheme: null } as const;
  checkTest(`guide-card: check 2, the card's controls (Stop) at least ${c9('target_min_px')}px and ${c9('target_gap_px')}px apart at ${size}`, [run], async (t) => {
    await withCard(size, {}, async (page) => {
      const b = await stop(page).boundingBox();
      assert.ok(b, 'the Stop control is on screen');
      t.diagnostic(`Stop at ${size}: ${Math.round(b.width * 10) / 10}x${Math.round(b.height * 10) / 10}`);
      const res = await runSizeCheck(t, page, VIEW, 2, size, CARD);
      if (!res) return;
      assert.match(res.notes.join(' '), /[1-9]\d* standalone control\(s\) at target_min_px/, 'the Stop control is measured');
      note(t, await known.run(run, () => {
        assert.deepEqual(res.problems, [], `guide-card check-2 at ${size}:\n${res.problems.join('\n')}`);
      }));
    });
  });
}

for (const size of sizeCheckSizes(VIEW, 3)) {
  const run = { view: VIEW, check: 'check-3', size, scheme: null } as const;
  checkTest(`guide-card: check 3, no card text under ${c9('text_min_rem')}rem${contextSize(size).hasTouch ? ` and no text field under ${c9('control_text_min_px_touch')}px` : ''} at ${size}`, [run], async (t) => {
    // Both cards: a step's (title, text, Stop) and the longer message shown when the control is gone.
    // Both are measured first and the known-failure rule is applied once for the run: applied per card, a
    // failure on one card only could never be recorded (no file fails the test, a file says "delete it").
    const problems: string[] = [];
    for (const lost of [false, true]) {
      let skipped = false;
      await withCard(size, { lost }, async (page) => {
        const res = await runSizeCheck(t, page, VIEW, 3, size, CARD);
        if (!res) { skipped = true; return; }
        assert.match(res.notes.join(' '), /[1-9]\d* text run\(s\)/, "the card's text is measured");
        problems.push(...res.problems.map((x) => `${lost ? 'lost' : 'step'} card: ${x}`));
      });
      if (skipped) return;
    }
    note(t, await known.run(run, () => {
      assert.deepEqual(problems, [], `guide-card check-3 at ${size}:\n${problems.join('\n')}`);
    }));
  });
}

test('checks 2 and 3 are planned at exactly the sizes the scorecard gate asks for (requiredCoverage)', () => {
  const planned = known.planned.filter((p) => p.view === VIEW && /^check-[23]$/.test(p.check)).map((p) => `${p.check}@${p.size}`).sort();
  assert.deepEqual(planned, gateSizeChecks(VIEW));
});

test('the shared probe measures only inside `within`, and a `within` that matches nothing cannot be measured', { timeout: 60_000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.setContent('<p style="font-size:8px">host text</p><input style="font-size:10px" value="host"><div class="card" style="font-size:14px"><p>card text</p><button style="width:48px;height:48px">Stop</button></div>');
    // tsx compiles with keepNames, so the probe calls esbuild's __name helper (no navigation, so no init script).
    await page.evaluate('window.__name = (f) => f');
    const args3 = { check: 3 as const, touch: true, textMinRem: 0.75, controlMinPx: 16 };
    const whole = await page.evaluate(probe, args3);
    assert.equal(whole.problems.length, 2, `the host page's 8px text and 10px field fail on the whole page: ${whole.problems.join('; ')}`);
    assert.deepEqual((await page.evaluate(probe, { ...args3, within: '.card' })).problems, []);
    const args2 = { check: 2 as const, touch: true, targetMin: 44, gapMin: 8, inlineMin: 24, equivalent: [] };
    assert.notDeepEqual((await page.evaluate(probe, args2)).problems, [], 'the host field is under 44px');
    assert.deepEqual((await page.evaluate(probe, { ...args2, within: '.card' })).problems, []);
    assert.match((await page.evaluate(probe, { ...args3, within: '.missing' })).broken ?? '', /nothing on the page matches \.missing/);
  } finally {
    await page.close();
  }
});

/** Tabs to the Stop control and asserts it shows a visible focus style (throws an AssertionError if not). */
async function stopFocus(page: Page): Promise<() => void> {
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
  return () => {
    assert.ok(reached, 'Tab reaches the Stop control');
    assert.ok(visible, 'the Stop control matches :focus-visible');
    const transparent = (c: string) => /rgba\(.*,\s*0\)$/.test(c) || c === 'transparent';
    const outline = focused.outlineStyle !== 'none' && parseFloat(focused.outlineWidth) >= 1 && !transparent(focused.outlineColor);
    const changed = focused.boxShadow !== before.boxShadow || focused.borderColor !== before.borderColor || focused.background !== before.background;
    assert.ok(outline || changed, `no visible focus style: ${JSON.stringify({ before, focused })}`);
  };
}

checkTest('guide-card: the Stop control shows a visible focus style when reached by keyboard, at phone', [{ view: VIEW, check: 'guide.stop-focus', size: 'phone', scheme: null }], async (t) => {
  await withCard('phone', {}, async (page) => {
    note(t, await known.run({ view: VIEW, check: 'guide.stop-focus', size: 'phone', scheme: null }, await stopFocus(page)));
  });
});

checkTest('guide-card: the Stop control shows its own focus style on a host page that removes outlines, at phone', [{ view: VIEW, check: 'guide.stop-focus-reset', size: 'phone', scheme: null }], async (t) => {
  await withCard('phone', { reset: true }, async (page) => {
    note(t, await known.run({ view: VIEW, check: 'guide.stop-focus-reset', size: 'phone', scheme: null }, await stopFocus(page)));
  });
});

for (const size of CARD_WIDTH_SIZES) {
  checkTest(`guide-card: the card lies inside the viewport at ${size} (${contextSize(size).viewport.width} wide)`, [{ view: VIEW, check: 'guide.card-width', size, scheme: null }], async (t) => {
    // Two cards: a step beside its control, and the longer message shown, centred, when the control is gone.
    const boxes: { card: string; left: number; top: number; right: number; bottom: number }[] = [];
    for (const lost of [false, true]) {
      await withCard(size, { lost }, async (page) => {
        const b = await page.locator('[data-ariadne-guide=card]').boundingBox();
        assert.ok(b, 'the card is on screen');
        boxes.push({ card: lost ? 'lost' : 'step', left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height });
      });
    }
    const vp = contextSize(size).viewport;
    t.diagnostic(`card boxes at ${vp.width}x${vp.height}: ${JSON.stringify(boxes.map((x) => ({ ...x, left: Math.round(x.left), top: Math.round(x.top), right: Math.round(x.right), bottom: Math.round(x.bottom) })))}`);
    note(t, await known.run({ view: VIEW, check: 'guide.card-width', size, scheme: null }, () => {
      // Half a pixel of slack each way for sub-pixel layout.
      const out = boxes.filter((x) => x.left < -0.5 || x.top < -0.5 || x.right > vp.width + 0.5 || x.bottom > vp.height + 0.5);
      assert.deepEqual(out, [], `card boxes leave the ${vp.width}x${vp.height} viewport: ${JSON.stringify(out)}`);
    }));
  });
}

checkTest('guide-card: under reduced motion neither the ring nor the card has a transition, at phone', [{ view: VIEW, check: 'guide.reduced-motion', size: 'phone', scheme: null }], async (t) => {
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
  checkTest(`guide-card: axe (WCAG 2.1 AA, 2.2 AA) of the card at phone, ${scheme}`, [{ view: VIEW, check: 'guide.axe', size: 'phone', scheme }], async (t) => {
    await withCard('phone', { scheme }, async (page) => {
      // The scan runs outside the check: a scanner error fails the test, file or no file.
      const r = await new AxeBuilder({ page }).include('[data-ariadne-guide]').withTags(AXE_TAGS).analyze();
      const found = r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      note(t, await known.run({ view: VIEW, check: 'guide.axe', size: 'phone', scheme }, () => {
        assert.deepEqual(found, [], `axe violations:\n${found.join('\n')}`);
      }));
    });
  });
}

// ---------- story guide-fixes: Stop, the card's width at the edges, Escape, motion on, the look ----------

const CARD_BG = 'rgb(17, 24, 39)'; // #111827

test('guide-card, phone: Stop has a 44x44 hit area, and a click anywhere inside it stops the walk', { timeout: 60_000 }, async () => {
  for (const corner of ['top-left', 'bottom-right'] as const) {
    await withCard('phone', {}, async (page) => {
      const b = await stop(page).boundingBox();
      assert.ok(b && b.width >= 44 && b.height >= 44, `Stop is ${b?.width}x${b?.height}`);
      await page.touchscreen.tap(corner === 'top-left' ? b.x + 1 : b.x + b.width - 1, corner === 'top-left' ? b.y + 1 : b.y + b.height - 1);
      await page.waitForFunction(() => !document.querySelector('[data-ariadne-guide]'));
      assert.deepEqual(await page.evaluate(() => (window as any).__stops), ['closed'], `a tap at the ${corner} corner stops the walk`);
    });
  }
});

test('guide-card, phone: Stop shows a 2px outline unlike the card background when focused, none when not, on a host page that removes outlines', { timeout: 60_000 }, async () => {
  await withCard('phone', { reset: true }, async (page) => {
    const look = () => stop(page).evaluate((b) => {
      const s = getComputedStyle(b);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor, focused: document.activeElement === b };
    });
    const before = await look();
    assert.equal(before.focused, false);
    assert.equal(before.style, 'none', 'no outline while Stop is not focused');
    for (let i = 0; i < 20 && !(await look()).focused; i++) await page.keyboard.press('Tab');
    const on = await look();
    assert.ok(on.focused, 'Tab reaches Stop');
    assert.ok(on.style !== 'none' && on.width >= 2, `outline ${on.style} ${on.width}px`);
    assert.notEqual(on.color, CARD_BG, 'the outline colour differs from the card background');
    await page.keyboard.press('Shift+Tab');
    assert.equal((await look()).style, 'none', 'the outline goes when focus leaves');
  });
});

for (const size of CARD_WIDTH_SIZES) {
  test(`guide-card, ${size}: the card lies inside the viewport for a control at the left edge, at the right edge and with no target, with no sideways scroll`, { timeout: 60_000 }, async () => {
    const vp = contextSize(size).viewport;
    for (const at of ['left', 'right', null] as const) {
      await withCard(size, at ? { at } : { lost: true }, async (page) => {
        const r = await page.evaluate(() => {
          const b = document.querySelector('[data-ariadne-guide=card]')!.getBoundingClientRect();
          const se = document.scrollingElement!;
          return { left: b.left, right: b.right, sideways: se.scrollWidth - se.clientWidth };
        });
        const where = at ?? 'no target';
        assert.ok(r.left >= -0.5 && r.right <= vp.width + 0.5, `${where}: card ${Math.round(r.left)}..${Math.round(r.right)} of ${vp.width}`);
        assert.ok(r.sideways <= 1, `${where}: the page scrolls sideways by ${r.sideways}px`);
      });
    }
  });
}

test('guide-card: Escape stops the walk with reason "escape", removes the ring and the card, and calls onStop', { timeout: 60_000 }, async () => {
  await withCard('phone', {}, async (page) => {
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-ariadne-guide]'));
    assert.deepEqual(await page.evaluate(() => (window as any).__stops), ['escape']);
  });
});

test('guide-card: without reduced motion the ring keeps its 0.15s transition and the card has none', { timeout: 60_000 }, async () => {
  await withCard('phone', {}, async (page) => {
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), false);
    const d = await page.evaluate(() => ['ring', 'card'].map((k) => getComputedStyle(document.querySelector(`[data-ariadne-guide=${k}]`)!).transitionDuration));
    assert.deepEqual(d, ['0.15s', '0s']);
  });
});

test('guide-card, desktop: the card and the ring keep their neutral look (colours, font, padding, radius, shadow, z-index, outline)', { timeout: 60_000 }, async () => {
  await withCard('desktop', {}, async (page) => {
    const look = await page.evaluate(() => {
      const c = getComputedStyle(document.querySelector('[data-ariadne-guide=card]')!);
      const r = getComputedStyle(document.querySelector('[data-ariadne-guide=ring]')!);
      return {
        card: { bg: c.backgroundColor, color: c.color, font: `${c.fontSize}/${c.lineHeight} ${c.fontFamily}`, padding: c.padding, radius: c.borderRadius, shadow: c.boxShadow, z: c.zIndex, maxWidth: c.maxWidth },
        ring: { outline: `${r.outlineWidth} ${r.outlineStyle} ${r.outlineColor}`, offset: r.outlineOffset, shadow: r.boxShadow, radius: r.borderRadius, z: r.zIndex },
      };
    });
    assert.deepEqual(look.card, {
      bg: CARD_BG, color: 'rgb(249, 250, 251)', font: '14px/19.6px system-ui, sans-serif', padding: '10px 12px', radius: '8px',
      shadow: 'rgba(0, 0, 0, 0.3) 0px 4px 16px 0px', z: '2147483647', maxWidth: '320px',
    });
    assert.deepEqual(look.ring, { outline: '3px solid rgb(37, 99, 235)', offset: '0px', shadow: 'rgba(37, 99, 235, 0.25) 0px 0px 0px 4px', radius: '8px', z: '2147483646' });
  });
});

test('every guide-card known-failure file is covered by a planned check (judged before the first test too)', () => {
  assertFilesPlanned();
});
