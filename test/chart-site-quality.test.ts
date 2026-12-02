// Quality checks for the chart viewer (src/viewer), views viewer-graph and viewer-table: axe in both
// themes at desktop-suite and phone size, target size and text size (checks 2 and 3), and no animation
// under reduced motion. Builds a site from synthetic runs (test/chart-helpers.ts) and opens it from
// file://, as test/chart-site.test.ts does. A check that fails is allowed only while its known-failure
// file (contract C8, family viewer-guide) says so; see test/known-failures.ts.
import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { CHART_DEFAULTS } from '../src/chart-config.ts';
import { buildSite } from '../src/chart-site.ts';
import { demoGraph } from './chart-helpers.ts';
import { KnownFailures, parseKnownFailure, readFamily, type Outcome, type Scheme, type SizeId } from './known-failures.ts';

/** C9 `target_min_px`: the smallest hit area, in CSS pixels, each way. */
const TARGET_MIN_PX = 44;
/** C9 `text_min_rem`: the smallest computed text size, in rem of the root font size. */
const TEXT_MIN_REM = 0.75;
/** WCAG 2.1 AA and WCAG 2.2 AA (AA includes level A). */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** C15 sizes used here. */
const SIZES = {
  'desktop-suite': { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, hasTouch: false, isMobile: false },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
} as const satisfies Partial<Record<SizeId, unknown>>;
type Size = keyof typeof SIZES;
type View = 'viewer-graph' | 'viewer-table';
const VIEWS: readonly View[] = ['viewer-graph', 'viewer-table'];
const SCHEMES: readonly Scheme[] = ['light', 'dark'];

const known = new KnownFailures('viewer-guide');

/** Browser checks are registered through this, so the last test knows whether every one of them ran. */
let planned = 0;
let ran = 0;
function checkTest(name: string, fn: (t: TestContext) => Promise<void>): void {
  planned++;
  test(name, { timeout: 90_000 }, async (t) => {
    ran++;
    await fn(t);
  });
}

let browser: Browser;
let root: string;
let site: string;

before(async () => {
  browser = await chromium.launch();
  root = mkdtempSync(join(tmpdir(), 'ariadne-chart-quality-'));
  const p = await browser.newPage({ viewport: { width: 320, height: 200 } });
  await p.setContent('<h1>Settings</h1>');
  const png = await p.screenshot({ type: 'png' });
  await p.close();
  const runs: string[] = [];
  for (const [name, w, h] of [['desktop', 1280, 800], ['phone', 390, 844]] as const) {
    const id = `demo-${name}`;
    const g = demoGraph(id, { name, width: w, height: h });
    g.states.find((s) => s.id === 'settings')!.screenshot = { path: 'screens/settings.png', kind: 'full-page', format: 'png', width: 320, height: 200, scrollX: 0, scrollY: 0 };
    const dir = join(root, `run-${name}`);
    mkdirSync(join(dir, 'screens'), { recursive: true });
    writeFileSync(join(dir, 'graph.json'), JSON.stringify(g));
    writeFileSync(join(dir, 'screens/settings.png'), png);
    // measures.json gives the site a flow ("help"), so the viewer can fit one, and a heavy screen.
    writeFileSync(join(dir, 'measures.json'), JSON.stringify({
      snapshotId: id,
      screens: [
        { stateId: 'home', score: 20, heavy: false },
        { stateId: 'helpa', score: 15, heavy: false },
        { stateId: 'helpb', score: 10, heavy: false, deadEnd: true },
        { stateId: 'settings', score: 70, heavy: true, heavyReasons: ['controls 120 > 100'], controls: 120 },
      ],
      deadEnds: ['helpb'],
      flows: [{
        name: 'help', found: true, steps: 2, long: false,
        path: [{ from: 'home', to: 'helpa', label: 'Help', activated: true }, { from: 'helpa', to: 'helpb', label: 'More', activated: true }],
      }],
    }));
    runs.push(dir);
  }
  site = join(root, 'site');
  await buildSite({ runs, outDir: site, config: CHART_DEFAULTS, ariadneVersion: 'test' });
});

after(async () => {
  await browser?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

/** Opens the viewer in a fresh context, runs `fn`, and fails on any page error. */
async function withViewer(size: Size, scheme: Scheme, extra: { reducedMotion?: 'reduce' }, fn: (page: Page) => Promise<void>): Promise<void> {
  const ctx: BrowserContext = await browser.newContext({ ...SIZES[size], colorScheme: scheme, ...extra });
  try {
    // tsx compiles with keepNames, so functions passed to page.evaluate call esbuild's __name helper.
    await ctx.addInitScript('window.__name = (f) => f');
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + join(site, 'index.html'));
    await page.waitForFunction(() => (window as any).ariadneViewer?.cy?.nodes('[!stub]').length > 0);
    // The viewer starts its theme from the OS setting; the Dark toggle is left alone.
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), scheme);
    if (size === 'phone') {
      await page.click('#toggle-filters');
      await page.locator('#filters').waitFor({ state: 'visible' });
    }
    await fn(page);
    assert.deepEqual(errors, []);
  } finally {
    await ctx.close();
  }
}

/** The graph view with a heavy screen's details panel open (its tags, screenshot and close button). */
async function showGraph(page: Page): Promise<void> {
  await page.evaluate(() => (window as any).ariadneViewer.select('settings', false));
  await page.locator('#panel').waitFor({ state: 'visible' });
  await page.locator('#panel .tag.heavy').waitFor();
  await page.locator('#panel img.shot').evaluate((i: HTMLImageElement) => i.decode().catch(() => {}));
}

async function showTable(page: Page): Promise<void> {
  await page.click('#table-btn');
  await page.locator('#table-view table').waitFor({ state: 'visible' });
}

const show = (view: View, page: Page) => (view === 'viewer-graph' ? showGraph(page) : showTable(page));

/** Notes an expected failure (and its file) in the test's output. */
function note(t: { diagnostic: (m: string) => void }, out: Outcome): void {
  if (out.status === 'expected-failure') t.diagnostic(`expected failure, ${relative(process.cwd(), out.file)}: ${out.message.replace(/\s*\n\s*/g, '; ').slice(0, 400)}`);
}

// ---------- the known-failure rule (C8) ----------

test('known-failure rule: an expected failure passes, a hold with a file fails, a failure without a file fails', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ariadne-known-failures-'));
  try {
    mkdirSync(join(tmp, 'viewer-guide'));
    const file = (o: Record<string, unknown>) => ({ schema: 1, family: 'viewer-guide', scheme: null, fix_story: 'viewer-fixes', recorded: '2026-12-02', note: 'n', ...o });
    writeFileSync(join(tmp, 'viewer-guide/viewer-graph.check-3.json'), JSON.stringify(file({ view: 'viewer-graph', check: 'check-3', sizes: ['phone'] })));
    writeFileSync(join(tmp, 'viewer-guide/viewer-graph.viewer.axe.json'), JSON.stringify(file({ view: 'viewer-graph', check: 'viewer.axe', sizes: ['phone'], scheme: 'dark' })));
    const kf = new KnownFailures('viewer-guide', tmp);
    const fails = () => { throw new Error('legend at 10px'); };
    const holds = () => {};

    // 1. fails, file present: passes
    const out = await kf.run({ view: 'viewer-graph', check: 'check-3', size: 'phone', scheme: null }, fails);
    assert.equal(out.status, 'expected-failure');
    // 2. holds, file present: fails and names the file to delete
    await assert.rejects(kf.run({ view: 'viewer-graph', check: 'check-3', size: 'phone', scheme: null }, holds), (e: Error) => {
      assert.match(e.message, /viewer-graph check-3 at phone holds/);
      assert.match(e.message, /Delete \S*viewer-guide\/viewer-graph\.check-3\.json/);
      return true;
    });
    // 3. fails, no file: fails with the check's own message
    await assert.rejects(kf.run({ view: 'viewer-table', check: 'check-3', size: 'phone', scheme: null }, fails),
      /no known-failure file viewer-guide\/viewer-table\.check-3\.json expects it:\nlegend at 10px/);
    // holds, no file: passes
    assert.equal((await kf.run({ view: 'viewer-table', check: 'check-3', size: 'phone', scheme: null }, holds)).status, 'held');
    // a file covers only its sizes and its scheme
    await assert.rejects(kf.run({ view: 'viewer-graph', check: 'check-3', size: 'desktop-suite', scheme: null }, fails), /does not list desktop-suite/);
    assert.equal((await kf.run({ view: 'viewer-graph', check: 'viewer.axe', size: 'phone', scheme: 'dark' }, fails)).status, 'expected-failure');
    await assert.rejects(kf.run({ view: 'viewer-graph', check: 'viewer.axe', size: 'phone', scheme: 'light' }, fails), /does not list phone in dark/);
    assert.equal((await kf.run({ view: 'viewer-graph', check: 'viewer.axe', size: 'phone', scheme: 'light' }, holds)).status, 'held');
    // every file was consulted at its sizes; a fresh reader has consulted none
    assert.deepEqual(kf.unused(['viewer-graph']), []);
    assert.equal(new KnownFailures('viewer-guide', tmp).unused(['viewer-graph']).length, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('known-failure reader rejects an unknown schema, an unknown key and other malformed files', () => {
  const good = { schema: 1, family: 'viewer-guide', view: 'guide-card', check: 'guide.axe', sizes: ['phone'], scheme: 'light', fix_story: 'guide-fixes', recorded: '2026-12-02', note: '' };
  const name = 'guide-card.guide.axe.json';
  assert.equal(parseKnownFailure(JSON.stringify(good), 'viewer-guide', name).check, 'guide.axe');
  const bad: [Record<string, unknown>, RegExp, string?][] = [
    [{ ...good, schema: 2 }, /unknown schema 2/],
    [{ ...good, extra: true }, /unknown key "extra"/],
    [(({ note: _n, ...rest }) => rest)(good), /missing key "note"/],
    [{ ...good, sizes: ['mobile'] }, /unknown size "mobile"/],
    [{ ...good, sizes: [] }, /non-empty/],
    [{ ...good, scheme: 'dim' }, /scheme must be/],
    [{ ...good, family: 'sweep' }, /not its folder's/],
    [{ ...good, view: 'viewer' }, /unknown view/],
    [{ ...good, check: 'check-12' }, /neither check-1\.\.check-11/],
    [{ ...good, recorded: 'today' }, /recorded must be a date/],
    [{ ...good, fix_story: '' }, /fix_story/],
    [good, /file name must be "guide-card\.guide\.axe\.json"/, 'guide-card.check-2.json'],
  ];
  for (const [o, re, n] of bad) assert.throws(() => parseKnownFailure(JSON.stringify(o), 'viewer-guide', n ?? name), re, JSON.stringify(o));
  const tmp = mkdtempSync(join(tmpdir(), 'ariadne-known-failures-'));
  try {
    mkdirSync(join(tmp, 'viewer-guide'));
    writeFileSync(join(tmp, 'viewer-guide', name), JSON.stringify({ ...good, schema: 3 }));
    assert.throws(() => readFamily('viewer-guide', tmp), /viewer-guide\/guide-card\.guide\.axe\.json: unknown schema 3/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------- axe (check 7 for these views) ----------

for (const view of VIEWS) {
  for (const size of Object.keys(SIZES) as Size[]) {
    for (const scheme of SCHEMES) {
      checkTest(`${view}: axe (WCAG 2.1 AA, 2.2 AA) at ${size}, ${scheme}`, async (t) => {
        await withViewer(size, scheme, {}, async (page) => {
          await show(view, page);
          note(t, await known.run({ view, check: 'viewer.axe', size, scheme }, async () => {
            const r = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
            const found = r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
            assert.deepEqual(found, [], `axe violations:\n${found.join('\n')}`);
          }));
        });
      });
    }
  }
}

// ---------- check 2: target size at phone ----------

for (const view of VIEWS) {
  checkTest(`${view}: check 2, every control at least ${TARGET_MIN_PX}x${TARGET_MIN_PX} at phone`, async (t) => {
    await withViewer('phone', 'light', {}, async (page) => {
      await show(view, page);
      const targets = await page.evaluate(() => {
        // Buttons (the close button and the panel's link buttons among them), selects, text and number
        // inputs, sortable headers, and chips: a chip's label is the hit area of the checkbox it holds.
        const sel = 'button, select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), .chip, th[tabindex], ' +
          'input[type=checkbox]:not(.chip input), input[type=radio]:not(.chip input)';
        const desc = (e: Element) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.classList.length ? '.' + [...e.classList].join('.') : '') +
          ((e.textContent ?? '').trim() ? ` "${(e.textContent ?? '').trim().slice(0, 24)}"` : (e.getAttribute('aria-label') ? ` [${e.getAttribute('aria-label')}]` : ''));
        return [...document.querySelectorAll(sel)]
          .filter((e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
          .map((e) => { const r = e.getBoundingClientRect(); return { what: desc(e), w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; })
          .filter((x) => x.w > 0 && x.h > 0);
      });
      assert.ok(targets.length >= 5, `found the controls (${targets.length})`);
      if (view === 'viewer-graph') assert.ok(targets.some((x) => x.what.startsWith('button#close-panel')), 'the close button is measured');
      if (view === 'viewer-table') assert.ok(targets.some((x) => x.what.startsWith('th')), 'the sort headers are measured');
      note(t, await known.run({ view, check: 'check-2', size: 'phone', scheme: null }, () => {
        const small = targets.filter((x) => x.w < TARGET_MIN_PX || x.h < TARGET_MIN_PX).map((x) => `${x.what} ${x.w}x${x.h}`);
        assert.deepEqual(small, [], `${small.length} of ${targets.length} controls under ${TARGET_MIN_PX}px:\n${small.join('\n')}`);
      }));
    });
  });
}

// ---------- check 3: no text under 0.75rem ----------

for (const view of VIEWS) {
  for (const size of Object.keys(SIZES) as Size[]) {
    checkTest(`${view}: check 3, no text under ${TEXT_MIN_REM}rem at ${size}`, async (t) => {
      await withViewer(size, 'light', {}, async (page) => {
        await show(view, page);
        const read = await page.evaluate((minRem) => {
          const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
          const min = minRem * rootPx;
          const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION']);
          const seen = new Map<string, number>();
          let texts = 0;
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const p = n.parentElement;
            if (!p || skip.has(p.tagName) || !(n.textContent ?? '').trim()) continue;
            if (!p.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || !p.getClientRects().length) continue;
            texts++;
            const px = parseFloat(getComputedStyle(p).fontSize);
            if (px >= min - 0.01) continue;
            const where = p.closest('[id]');
            const what = (where && where !== p ? `#${where.id} ` : '') + p.tagName.toLowerCase() + (p.id ? '#' + p.id : '') +
              (p.classList.length ? '.' + [...p.classList].join('.') : '') + ` ${px}px`;
            seen.set(what, (seen.get(what) ?? 0) + 1);
          }
          return { rootPx, min, texts, small: [...seen].map(([w, c]) => `${w} (${c} text${c === 1 ? '' : 's'})`) };
        }, TEXT_MIN_REM);
        assert.ok(read.texts > 10, `read the page's text (${read.texts})`);
        note(t, await known.run({ view, check: 'check-3', size, scheme: null }, () => {
          assert.deepEqual(read.small, [], `text under ${TEXT_MIN_REM}rem (${read.min}px):\n${read.small.join('\n')}`);
        }));
      });
    });
  }
}

// ---------- reduced motion ----------

checkTest('viewer-graph: under reduced motion, selecting a node and fitting a flow run no cy.animate with a duration', async (t) => {
  await withViewer('desktop-suite', 'light', { reducedMotion: 'reduce' }, async (page) => {
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    // Record each cy.animate call's duration (no duration means Cytoscape's default, which is not zero).
    await page.evaluate(() => {
      const w = window as any;
      const cy = w.ariadneViewer.cy;
      const orig = cy.animate;
      w.__anims = [];
      cy.animate = function (this: unknown, a: any, b: any) {
        const d = b && b.duration !== undefined ? b.duration : a && a.duration !== undefined ? a.duration : null;
        w.__anims.push(d);
        return orig.apply(this, arguments as any);
      };
      cy.animate.__recording = true;
    });
    // Select and centre a node: search, then Enter.
    await page.fill('#search', 'sett');
    await page.press('#search', 'Enter');
    await page.waitForFunction(() => (window as any).ariadneViewer.cy.$(':selected').id() === 'settings');
    // Fit a flow: the Flows panel, then the flow's name.
    await page.click('#flows-btn');
    await page.locator('#panel button.link', { hasText: 'help' }).click();
    await page.waitForFunction(() => (window as any).ariadneViewer.state.flow === 'help');
    const rec = await page.evaluate(() => ({ anims: (window as any).__anims as (number | null)[], still: !!(window as any).ariadneViewer.cy.animate.__recording }));
    assert.ok(rec.still, 'the recorder stayed on the Cytoscape instance');
    note(t, await known.run({ view: 'viewer-graph', check: 'viewer.reduced-motion', size: 'desktop-suite', scheme: null }, () => {
      const moving = rec.anims.filter((d) => !(typeof d === 'number' && d <= 0));
      assert.deepEqual(moving, [], `${moving.length} of ${rec.anims.length} cy.animate calls run with a duration under reduced motion: ${JSON.stringify(rec.anims)} ms`);
    }));
  });
});

test('every viewer known-failure file was used at each size it lists', (t) => {
  // A filtered run (--test-name-pattern) leaves checks out; their files are then not judged here.
  if (ran < planned) return t.skip(`${planned - ran} of ${planned} checks did not run`);
  assert.deepEqual(known.unused(VIEWS), []);
  for (const kf of known.files.values()) {
    if (!(VIEWS as readonly string[]).includes(kf.view)) continue;
    assert.equal(kf.fix_story, 'viewer-fixes', `${kf.file} names viewer-fixes`);
  }
});
