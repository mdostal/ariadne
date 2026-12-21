// Quality checks for the chart viewer (src/viewer), views viewer-graph and viewer-table: axe in both
// themes at desktop-suite and phone size, target size and text size (checks 2 and 3, the same checks as
// on the route views, at the sizes the scorecard's gate asks for; see test/size-checks.ts), and no
// animation under reduced motion. Builds a site from synthetic runs (test/chart-helpers.ts) and opens it from
// file://, as test/chart-site.test.ts does. A check that fails is allowed only while its known-failure
// file (contract C8, family viewer-guide) says so; see test/known-failures.ts.
import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';
import { CHART_DEFAULTS } from '../src/chart-config.ts';
import { buildSite } from '../src/chart-site.ts';
import { demoGraph } from './chart-helpers.ts';
import { KnownFailures, parseKnownFailure, readFamily, type CheckRun, type Outcome, type Scheme, type SizeId } from './known-failures.ts';
import { c9, contextSize, gateSizeChecks, runSizeCheck, sizeCheckSizes } from './size-checks.ts';

/** WCAG 2.1 AA and WCAG 2.2 AA (AA includes level A). */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Where axe runs (criterion 1: desktop-suite and phone); reduced motion runs at desktop-suite. */
const AXE_SIZES: readonly SizeId[] = ['desktop-suite', 'phone'];
type View = 'viewer-graph' | 'viewer-table';
const VIEWS: readonly View[] = ['viewer-graph', 'viewer-table'];
const SCHEMES: readonly Scheme[] = ['light', 'dark'];

const known = new KnownFailures('viewer-guide');

/**
 * Registers a browser check and plans the known-failure runs it makes, so stale files are judged
 * against the plan whatever subset of the tests a run selects.
 */
function checkTest(name: string, runs: Omit<CheckRun, 'family'>[], fn: (t: TestContext) => Promise<void>): void {
  for (const r of runs) known.plan(r);
  test(name, { timeout: 90_000 }, fn);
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

// Runs before the first test that runs, whatever --test-name-pattern selects: a known-failure file (or
// a size it lists) that no planned check covers fails the whole file. node:test can start a root hook
// while the module is still registering tests, so it waits one turn of the event loop for the plan.
before(async () => {
  await new Promise((r) => setImmediate(r));
  assertFilesPlanned();
});

function assertFilesPlanned(): void {
  assert.deepEqual(known.unplanned(VIEWS), [], 'stale known-failure files');
  for (const kf of known.files.values()) {
    if ((VIEWS as readonly string[]).includes(kf.view)) assert.equal(kf.fix_story, 'viewer-fixes', `${kf.file} names viewer-fixes`);
  }
}

after(async () => {
  await browser?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

/**
 * Opens the viewer (from `opts.site`, default the site built above) in a fresh context, runs `fn`, and
 * fails on any page error and on any request that would leave this host: only file:, data: and blob:
 * URLs and http://127.0.0.1 are let through; anything else is aborted and fails the test.
 */
async function withViewer(size: SizeId, scheme: Scheme, opts: { reducedMotion?: 'reduce'; site?: string }, fn: (page: Page) => Promise<void>): Promise<void> {
  const ctx: BrowserContext = await browser.newContext({ ...contextSize(size), colorScheme: scheme, ...(opts.reducedMotion ? { reducedMotion: opts.reducedMotion } : {}) });
  try {
    const blocked = await guardRequests(ctx);
    // tsx compiles with keepNames, so functions passed to page.evaluate call esbuild's __name helper.
    await ctx.addInitScript('window.__name = (f) => f');
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('file://' + join(opts.site ?? site, 'index.html'));
    await page.waitForFunction(() => (window as any).ariadneViewer?.cy?.nodes('[!stub]').length > 0);
    // The viewer starts its theme from the OS setting; the Dark toggle is left alone.
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), scheme);
    // At phone width (720px and under) the filters sit behind a toggle; open them so they are measured.
    if (await page.locator('#toggle-filters').isVisible()) {
      await page.click('#toggle-filters');
      await page.locator('#filters').waitFor({ state: 'visible' });
    }
    await fn(page);
    assert.deepEqual(errors, []);
    assert.deepEqual(blocked, [], 'requests that would leave this host');
  } finally {
    await ctx.close();
  }
}

/** Aborts every request but file:, data:, blob: and http://127.0.0.1; returns the list of aborted URLs. */
async function guardRequests(ctx: BrowserContext): Promise<string[]> {
  const blocked: string[] = [];
  await ctx.route(() => true, (route) => {
    const url = new URL(route.request().url());
    const local = ['file:', 'data:', 'blob:'].includes(url.protocol) || (url.protocol === 'http:' && url.hostname === '127.0.0.1');
    if (local) return route.fallback();
    blocked.push(url.href);
    return route.abort('blockedbyclient');
  });
  return blocked;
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
    for (const size of ['phone', 'desktop-suite'] as const) {
      for (const scheme of [null, 'light', 'dark'] as const) {
        for (const view of ['viewer-graph', 'viewer-table']) for (const check of ['check-3', 'viewer.axe']) kf.plan({ view, check, size, scheme });
      }
    }
    const fails = () => assert.fail('legend at 10px');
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
    // a run that was never planned is refused
    await assert.rejects(kf.run({ view: 'viewer-graph', check: 'check-2', size: 'phone', scheme: null }, holds), /was not planned/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('known-failure rule: only an assertion failure counts; any other error is rethrown, file or no file', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ariadne-known-failures-'));
  try {
    mkdirSync(join(tmp, 'viewer-guide'));
    writeFileSync(join(tmp, 'viewer-guide/viewer-graph.viewer.axe.json'), JSON.stringify({
      schema: 1, family: 'viewer-guide', view: 'viewer-graph', check: 'viewer.axe', sizes: ['phone'], scheme: null, fix_story: 'viewer-fixes', recorded: '2026-12-02', note: '',
    }));
    const kf = new KnownFailures('viewer-guide', tmp);
    const withFile = { view: 'viewer-graph', check: 'viewer.axe', size: 'phone', scheme: null } as const;
    const noFile = { view: 'viewer-table', check: 'viewer.axe', size: 'phone', scheme: null } as const;
    kf.plan(withFile);
    kf.plan(noFile);
    const crash = () => { throw new TypeError('axe.run is not a function'); };
    // A crash is not the expected failure, even with a file present.
    await assert.rejects(kf.run(withFile, crash), (e: Error) => e instanceof TypeError && e.message === 'axe.run is not a function');
    await assert.rejects(kf.run(noFile, crash), (e: Error) => e instanceof TypeError);
    await assert.rejects(kf.run(withFile, async () => { throw new Error('page closed'); }), /^Error: page closed$/m);
    // An AssertionError, or anything carrying node:assert's ERR_ASSERTION code, is.
    assert.equal((await kf.run(withFile, () => assert.equal(1, 2))).status, 'expected-failure');
    assert.equal((await kf.run(withFile, () => { throw Object.assign(new Error('x'), { code: 'ERR_ASSERTION' }); })).status, 'expected-failure');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('known-failure files: a stale file is found from the plan, and the viewer-guide family takes only its three views', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'ariadne-known-failures-'));
  try {
    mkdirSync(join(tmp, 'viewer-guide'));
    const f = (view: string, check: string, sizes: string[]) => writeFileSync(join(tmp, `viewer-guide/${view}.${check}.json`), JSON.stringify({
      schema: 1, family: 'viewer-guide', view, check, sizes, scheme: null, fix_story: 'viewer-fixes', recorded: '2026-12-02', note: '',
    }));
    f('viewer-graph', 'check-3', ['phone', 'tablet']);
    f('viewer-graph', 'check-9', ['phone']);
    const kf = new KnownFailures('viewer-guide', tmp);
    // Planned, not run: the plan alone decides, so a filtered run cannot hide a stale file.
    kf.plan({ view: 'viewer-graph', check: 'check-3', size: 'phone', scheme: null });
    assert.deepEqual(kf.unplanned(['viewer-graph']).map((x) => x.replace(/^.*viewer-guide\//, '')), [
      'viewer-graph.check-3.json lists tablet, where no check of viewer-graph check-3 is planned',
      'viewer-graph.check-9.json lists phone, where no check of viewer-graph check-9 is planned',
    ]);
    f('home', 'check-2', ['phone']);
    assert.throws(() => new KnownFailures('viewer-guide', tmp), /viewer-guide\/home\.check-2\.json: view "home" is not in family viewer-guide/);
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
  for (const size of AXE_SIZES) {
    for (const scheme of SCHEMES) {
      checkTest(`${view}: axe (WCAG 2.1 AA, 2.2 AA) at ${size}, ${scheme}`, [{ view, check: 'viewer.axe', size, scheme }], async (t) => {
        await withViewer(size, scheme, {}, async (page) => {
          await show(view, page);
          // The scan runs outside the check: a scanner error fails the test, file or no file.
          const r = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
          const found = r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
          note(t, await known.run({ view, check: 'viewer.axe', size, scheme }, () => {
            assert.deepEqual(found, [], `axe violations:\n${found.join('\n')}`);
          }));
        });
      });
    }
  }
}

// ---------- checks 2 and 3: the route views' definitions, at the gate's sizes ----------

/**
 * Elements in the tab order that the shared probe does not count as controls (its list is native
 * controls and ARIA widget roles): here, the table's sortable column headers (th tabindex=0). They are
 * targets too, so check 2 here also holds them to target_min_px. This only adds targets; it never
 * excuses one the probe measures.
 */
async function tabOrderTargets(page: Page): Promise<{ what: string; w: number; h: number }[]> {
  return page.evaluate(() => {
    const native = 'a[href], button, input, select, textarea, summary, [role]';
    return [...document.querySelectorAll('[tabindex]:not([tabindex="-1"])')]
      .filter((e) => !e.matches(native) && e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      .map((e) => {
        const r = e.getBoundingClientRect();
        const what = e.tagName.toLowerCase() + (e.classList.length ? '.' + [...e.classList].join('.') : '') + ` "${(e.textContent ?? '').trim().slice(0, 24)}"`;
        return { what, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
      })
      .filter((x) => x.w > 0 && x.h > 0);
  });
}

for (const view of VIEWS) {
  for (const size of sizeCheckSizes(view, 2)) {
    const run = { view, check: 'check-2', size, scheme: null } as const;
    checkTest(`${view}: check 2, controls at least ${c9('target_min_px')}px and ${c9('target_gap_px')}px apart at ${size}`, [run], async (t) => {
      await withViewer(size, 'light', {}, async (page) => {
        await show(view, page);
        const res = await runSizeCheck(t, page, view, 2, size);
        if (!res) return;
        const counted = res.notes.join(' ').match(/(\d+) standalone control\(s\) at target_min_px, (\d+) inline link/);
        assert.ok(counted && Number(counted[1]) + Number(counted[2]) >= 5, `found the controls: ${res.notes.join('; ')}`);
        const extra = await tabOrderTargets(page);
        if (view === 'viewer-table') assert.ok(extra.some((x) => x.what.startsWith('th')), 'the sort headers are measured');
        if (view === 'viewer-graph') {
          // The probe reports counts, not names: the two controls of the open panel must be rendered when it runs.
          assert.ok(await page.locator('button#close-panel').isVisible(), 'the close button is on screen, so it is measured');
          assert.ok(await page.locator('a', { hasText: '/settings' }).first().isVisible(), 'the route link is on screen, so it is measured');
        }
        const min = c9('target_min_px');
        const smallExtra = extra.filter((x) => x.w < min || x.h < min).map((x) => `${x.what} ${x.w}x${x.h}`);
        const problems = [...res.problems, ...(smallExtra.length ? [`${smallExtra.length} tab-order target(s) under target_min_px: ${smallExtra.join('; ')}`] : [])];
        t.diagnostic(`${view} check-2 at ${size}, tab-order targets beyond the probe's controls: ${extra.length ? extra.map((x) => `${x.what} ${x.w}x${x.h}`).join('; ') : 'none'}`);
        note(t, await known.run(run, () => {
          assert.deepEqual(problems, [], `${view} check-2 at ${size}:\n${problems.join('\n')}`);
        }));
      });
    });
  }
}

for (const view of VIEWS) {
  for (const size of sizeCheckSizes(view, 3)) {
    const run = { view, check: 'check-3', size, scheme: null } as const;
    checkTest(`${view}: check 3, no text under ${c9('text_min_rem')}rem${contextSize(size).hasTouch ? ` and no text field under ${c9('control_text_min_px_touch')}px` : ''} at ${size}`, [run], async (t) => {
      await withViewer(size, 'light', {}, async (page) => {
        await show(view, page);
        const res = await runSizeCheck(t, page, view, 3, size);
        if (!res) return;
        const counted = res.notes.join(' ').match(/(\d+) text run\(s\)/);
        assert.ok(counted && Number(counted[1]) > 10, `read the page's text: ${res.notes.join('; ')}`);
        note(t, await known.run(run, () => {
          assert.deepEqual(res.problems, [], `${view} check-3 at ${size}:\n${res.problems.join('\n')}`);
        }));
      });
    });
  }
}

test('checks 2 and 3 are planned at exactly the sizes the scorecard gate asks for (requiredCoverage)', () => {
  for (const view of VIEWS) {
    const planned = known.planned.filter((p) => p.view === view && /^check-[23]$/.test(p.check)).map((p) => `${p.check}@${p.size}`).sort();
    assert.deepEqual(planned, gateSizeChecks(view), view);
  }
});

test('checks 2 and 3 have one definition: geometry.spec.ts runs the shared probe and holds no copy of it', () => {
  const spec = readFileSync(join(import.meta.dirname, '../ui/e2e/mobile/geometry.spec.ts'), 'utf8');
  assert.match(spec, /^import \{ probe, sizeCheckArgs, sizeCheckThresholds\b[^}]*\} from "\.\/geometry-probe";$/m);
  assert.doesNotMatch(spec, /function probe\(|const isInlineLink|"target_gap_px", "exception_rules/, 'geometry.spec.ts defines checks 2 and 3 itself again');
  assert.match(spec, /case 2: return sizeCheckArgs\(2,/);
  assert.match(spec, /case 3: return sizeCheckArgs\(3,/);
});

// ---------- reduced motion ----------

interface Motion {
  /** Each animation started through Cytoscape's API: the method and its duration (null: the default). */
  anims: { via: string; duration: number | null }[];
  /** Whether the viewport or an element was animating on two frames in a row at any point. */
  sawMotion: boolean;
  /** Whether anything was animating on the next frame after each action. */
  afterAction: boolean[];
  /** The recorder and the frame sampler were still in place at the end. */
  still: boolean;
}

/**
 * Selects and centres a node (search, then Enter) and fits a flow (the Flows panel, then the flow's
 * name), and reports what moved. Two views of motion: every animation started through cy.animate,
 * cy.animation and a collection's animate and animation (with its duration), and the canvas itself
 * (cy.animated() and cy.elements().animated(), sampled on every frame and on the frame after each
 * action). A duration-0 animation ends within one frame, so motion is counted on two frames in a row.
 */
async function measureMotion(page: Page): Promise<Motion> {
  await page.evaluate(() => {
    const w = window as any;
    const cy = w.ariadneViewer.cy;
    w.__anims = [];
    w.__sawMotion = false;
    const dur = (a: any, b: any) => (b && b.duration !== undefined ? b.duration : a && a.duration !== undefined ? a.duration : null);
    let inside = 0; // cy.animate may start its animation through cy.animation: record the call once
    const wrap = (obj: any, name: string, via: string) => {
      const orig = obj[name];
      obj[name] = function (this: unknown, a: any, b: any) {
        if (!inside) w.__anims.push({ via, duration: dur(a, b) });
        inside++;
        try { return orig.apply(this, arguments as any); } finally { inside--; }
      };
      obj[name].__recording = true;
    };
    wrap(cy, 'animate', 'cy.animate');
    wrap(cy, 'animation', 'cy.animation');
    const proto = Object.getPrototypeOf(cy.collection());
    wrap(proto, 'animate', 'eles.animate');
    wrap(proto, 'animation', 'eles.animation');
    let run = 0;
    const tick = () => {
      const c = w.ariadneViewer.cy;
      run = c.animated() || c.elements().animated() || c.elements().some((e: any) => e.animated()) ? run + 1 : 0;
      if (run >= 2) w.__sawMotion = true;
      w.__sampling = requestAnimationFrame(tick);
    };
    w.__sampling = requestAnimationFrame(tick);
  });
  const nextFrame = () => page.evaluate(() => new Promise<boolean>((r) => requestAnimationFrame(() => {
    const c = (window as any).ariadneViewer.cy;
    r(c.animated() || c.elements().animated() || c.elements().some((e: any) => e.animated()));
  })));
  const afterAction: boolean[] = [];
  await page.fill('#search', 'sett');
  await page.press('#search', 'Enter');
  afterAction.push(await nextFrame());
  await page.waitForFunction(() => (window as any).ariadneViewer.cy.$(':selected').id() === 'settings');
  await page.click('#flows-btn');
  await page.locator('#panel button.link', { hasText: 'help' }).click();
  afterAction.push(await nextFrame());
  await page.waitForFunction(() => (window as any).ariadneViewer.state.flow === 'help');
  // Let a 250 ms animation (the viewer's own) run its course while the sampler watches.
  await page.waitForTimeout(400);
  return page.evaluate((after) => {
    const w = window as any;
    const cy = w.ariadneViewer.cy;
    const still = !!(cy.animate.__recording && cy.animation.__recording && Object.getPrototypeOf(cy.collection()).animate.__recording);
    return { anims: w.__anims, sawMotion: w.__sawMotion, afterAction: after, still };
  }, afterAction);
}

function assertNoMotion(m: Motion): void {
  const timed = m.anims.filter((a) => !(typeof a.duration === 'number' && a.duration <= 0));
  assert.deepEqual(
    { timedAnimations: timed, canvasMoved: m.sawMotion, movingAfterAction: m.afterAction.filter(Boolean).length },
    { timedAnimations: [], canvasMoved: false, movingAfterAction: 0 },
    `motion under reduced motion: ${timed.length} of ${m.anims.length} animations with a duration (${timed.map((a) => `${a.via} ${a.duration ?? 'default'} ms`).join(', ')}); ` +
    `canvas animating on consecutive frames: ${m.sawMotion}; animating on the frame after each action: ${JSON.stringify(m.afterAction)}`,
  );
}

checkTest('viewer-graph: under reduced motion, selecting a node and fitting a flow animate nothing', [{ view: 'viewer-graph', check: 'viewer.reduced-motion', size: 'desktop-suite', scheme: null }], async (t) => {
  await withViewer('desktop-suite', 'light', { reducedMotion: 'reduce' }, async (page) => {
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), true);
    const m = await measureMotion(page);
    assert.ok(m.still, 'the recorder stayed on the Cytoscape instance');
    note(t, await known.run({ view: 'viewer-graph', check: 'viewer.reduced-motion', size: 'desktop-suite', scheme: null }, () => assertNoMotion(m)));
  });
});

test('reduced-motion check: a viewer that animates through cy.animation(...).play() instead is still caught', { timeout: 90_000 }, async () => {
  // A scratch copy of the site with both cy.animate calls (select and showFlow in viewer.js) swapped for
  // cy.animation({..., duration: 250}).play(), with no reduced-motion check; the viewer still animates, so
  // the check must fail.
  const copy = join(root, 'site-animation-swap');
  cpSync(site, copy, { recursive: true });
  const js = readFileSync(join(copy, 'viewer.js'), 'utf8');
  let swaps = 0;
  const swapped = js.replace(/cy\.animate\((\{[\s\S]*?\}), \{ duration: animMs\(250\) \}\)/g, (_all, props: string) => {
    swaps++;
    return `cy.animation(Object.assign(${props}, { duration: 250 })).play()`;
  });
  assert.equal(swaps, 2, 'both cy.animate calls were swapped');
  assert.doesNotMatch(swapped, /cy\.animate\(/);
  writeFileSync(join(copy, 'viewer.js'), swapped);
  await withViewer('desktop-suite', 'light', { reducedMotion: 'reduce', site: copy }, async (page) => {
    const m = await measureMotion(page);
    assert.deepEqual(m.anims, [{ via: 'cy.animation', duration: 250 }, { via: 'cy.animation', duration: 250 }]);
    assert.equal(m.sawMotion, true, 'the canvas sampler saw the motion on its own');
    assert.throws(() => assertNoMotion(m), (e: unknown) => e instanceof assert.AssertionError);
  });
});

checkTest('viewer-graph: without reduced motion, selecting a node and fitting a flow still animate for 250 ms', [], async () => {
  await withViewer('desktop-suite', 'light', {}, async (page) => {
    assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches), false);
    const m = await measureMotion(page);
    assert.deepEqual(m.anims, [{ via: 'cy.animate', duration: 250 }, { via: 'cy.animate', duration: 250 }]);
  });
});

// ---------- story viewer-fixes: the digest-score ramp and its label, tokens, corners, the Dark toggle ----------

/** The mobile addendum's neutral ramp for the digest score (.pHive/design/ariadne-ui-g1/mobile-addendum.md, section 10). */
const DIGEST_RAMP = {
  light: ['#a7a7a7', '#919191', '#6f6f6f', '#505050', '#343434'],
  dark: ['#505050', '#686868', '#898989', '#a8a8a8', '#c7c7c7'],
} as const;
const DIGEST_LABEL = 'digest score (uncalibrated)';
/** The blue ramp the viewer used before viewer-fixes. */
const OLD_BLUE = ['#86b6ef', '#5598e7', '#2a78d6', '#1c5cab', '#0d366b', '#184f95', '#256abf', '#3987e5', '#6da7ec', '#b7d3f6'];
const REPO = join(import.meta.dirname, '..');
const VIEWER_FILES = ['shared.js', 'viewer.js', 'viewer.css', 'index.html'].map((f) => join(REPO, 'src/viewer', f));

/** ui/app/globals.css token values: the light block (`:root,`) and the dark block (prefers-color-scheme: dark). */
function pantheonTokens(): Record<'light' | 'dark', Record<string, string>> {
  const css = readFileSync(join(REPO, 'ui/app/globals.css'), 'utf8');
  const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');
  const lightAt = css.indexOf('\n:root,');
  assert.ok(darkAt > 0 && lightAt > 0 && lightAt < darkAt, 'found the light and dark token blocks');
  const read = (block: string) => Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
  return { light: read(css.slice(lightAt, darkAt)), dark: read(css.slice(darkAt, css.indexOf('\n}\n', css.indexOf('\n  }', darkAt)))) };
}

const hexRgb = (h: string) => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
/** Cytoscape writes rgb() without spaces; the DOM with them. */
const rgb = (c: string) => c.replace(/\s+/g, '').replace(/,/g, ', ');

test('viewer.all.digest-ramp-values: PALETTE.bins is the addendum ramp in both themes, in neither rule (a) palette; no old blue value is left in src/viewer', () => {
  const S = (globalThis as any).AriadneShared;
  assert.ok(S, 'shared.js is loaded (through src/chart-site.ts)');
  assert.deepEqual(S.PALETTE.light.bins, [...DIGEST_RAMP.light]);
  assert.deepEqual(S.PALETTE.dark.bins, [...DIGEST_RAMP.dark]);
  assert.deepEqual(S.binColors(CHART_DEFAULTS.scoreBins, 'light'), [...DIGEST_RAMP.light], 'five bins spread over the five steps');
  assert.deepEqual(S.binColors(CHART_DEFAULTS.scoreBins, 'dark'), [...DIGEST_RAMP.dark]);
  const tok = pantheonTokens();
  const ruleA = new Set<string>();
  for (const th of ['light', 'dark'] as const) {
    for (const [k, v] of Object.entries(tok[th])) if (/^--(relative-q|score-)\d$/.test(k)) ruleA.add(v);
  }
  assert.equal(ruleA.size, 20, 'read both rule (a) palettes in both themes');
  for (const c of [...DIGEST_RAMP.light, ...DIGEST_RAMP.dark]) assert.ok(!ruleA.has(c), `${c} is a rule (a) palette value`);
  for (const f of VIEWER_FILES) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const c of OLD_BLUE) assert.ok(!text.includes(c), `${relative(REPO, f)} still has ${c}`);
  }
});

test('viewer tokens: the custom properties and PALETTE take Pantheon token values in both themes; corners are square', () => {
  const tok = pantheonTokens();
  const css = readFileSync(join(REPO, 'src/viewer/viewer.css'), 'utf8');
  const block = (sel: RegExp) => {
    const m = css.match(sel);
    assert.ok(m, `found ${sel}`);
    return Object.fromEntries([...m[1]!.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((x) => [x[1]!, x[2]!.trim().toLowerCase()]));
  };
  const props = { light: block(/^\.viz-root \{([^}]*)\}/m), dark: block(/^:root\[data-theme="dark"\] \.viz-root \{([^}]*)\}/m) };
  const ROLE: Record<string, string> = {
    '--surface-1': '--paper', '--surface-2': '--paper-raised', '--border': '--hair', '--text-primary': '--ink',
    '--text-secondary': '--steel-text', '--accent': '--brass', '--link': '--brass-text', '--error': '--crit-text',
  };
  const S = (globalThis as any).AriadneShared;
  const PAL: Record<string, string> = {
    surface: '--paper', text: '--ink', muted: '--steel-text', edge: '--steel', section: '--paper-raised', sectionStroke: '--hair', accent: '--brass',
  };
  for (const th of ['light', 'dark'] as const) {
    assert.deepEqual(Object.keys(props[th]).sort(), Object.keys(ROLE).sort(), `${th}: the eight custom properties`);
    for (const [p, t] of Object.entries(ROLE)) assert.equal(props[th][p], tok[th][t], `${th} ${p} = ${t}`);
    for (const [k, t] of Object.entries(PAL)) assert.equal(S.PALETTE[th][k], tok[th][t], `${th} PALETTE.${k} = ${t}`);
  }
  // Every border-radius is 0, but the legend's round swatches (data marks that mirror the round nodes).
  const radii = [...css.matchAll(/([^{}]+)\{[^}]*?border-radius:\s*([^;]+);/g)].map((m) => ({ sel: m[1]!.trim().split('\n').pop()!.trim(), v: m[2]!.trim() }));
  assert.ok(radii.length >= 8, `read the radii: ${JSON.stringify(radii)}`);
  assert.deepEqual(radii.filter((r) => r.v !== '0' && r.sel !== '.legend .sw'), [], 'radii that are not 0');
});

for (const scheme of SCHEMES) {
  test(`viewer.all.digest-ramp-label, ${scheme}: graph fills, legend, exported SVG and PNG use the neutral ramp and the label`, { timeout: 90_000 }, async () => {
    await withViewer('desktop-suite', scheme, {}, async (page) => {
      const ramp = DIGEST_RAMP[scheme];
      const bins = CHART_DEFAULTS.scoreBins;
      const binOf = (score: number) => { let i = 0; while (i < bins.length && score >= bins[i]!) i++; return i; };
      // The graph: every screen node is filled with the step of its score's bin.
      const fills = await page.evaluate(() => (window as any).ariadneViewer.cy.nodes('[kind="screen"]').map((n: any) => ({ score: n.data('score'), fill: n.style('background-color') })));
      assert.ok(fills.length >= 4, 'read the node fills');
      for (const f of fills) assert.equal(rgb(f.fill), hexRgb(ramp[binOf(f.score)]!), `fill of a node scored ${f.score}`);
      // The legend: the label, then one swatch per bin in ramp order.
      const legend = await page.evaluate(() => {
        const lg = document.getElementById('legend')!;
        return { label: lg.querySelector('.muted')!.textContent, sw: [...lg.querySelectorAll('.sw:not(.ring):not(.dash):not(.acc)')].map((s) => getComputedStyle(s).backgroundColor) };
      });
      assert.equal(legend.label, DIGEST_LABEL);
      assert.deepEqual(legend.sw, ramp.map(hexRgb));
      // A score computed at build time keeps its suffix after the label.
      await page.evaluate(() => { (window as any).ariadneViewer.state.snap.scoreSource = 'computed'; });
      await page.click('#theme');
      await page.click('#theme');
      assert.equal(await page.locator('#legend .muted').first().textContent(), DIGEST_LABEL + ' (computed at build, no contrast audit)');
      await page.evaluate(() => { (window as any).ariadneViewer.state.snap.scoreSource = 'measures.json'; });
      // The exported SVG (what the SVG button downloads): the label and the ramp, in this theme.
      const svg: string = await page.evaluate(() => (window as any).ariadneViewer.currentSvg());
      assert.ok(svg.includes(`>${DIGEST_LABEL}</text>`), 'the exported SVG legend names the digest score');
      assert.doesNotMatch(svg, />Score<\/text>/);
      const svgFills = new Set([...svg.matchAll(/<circle [^>]*r="5" fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]));
      assert.deepEqual([...svgFills], [...ramp], 'the exported SVG legend swatches');
      for (const m of svg.matchAll(/<title>[^<]*\(score (\d+)\)<\/title><circle [^>]*fill="(#[0-9a-f]{6})"/g)) assert.equal(m[2], ramp[binOf(Number(m[1]))], `exported node scored ${m[1]}`);
      // The exported PNG (cy.png as exportPng calls it): the pixel at a node's centre is its step.
      const px = await page.evaluate(async () => {
        const v = (window as any).ariadneViewer;
        const cy = v.cy;
        cy.$(':selected').unselect();
        const scale = 2;
        const bg = getComputedStyle(document.getElementById('app')!).getPropertyValue('--surface-1');
        const blob: Blob = cy.png({ output: 'blob', full: true, scale, bg, maxWidth: 8000, maxHeight: 8000 });
        const img = await createImageBitmap(blob);
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const bb = cy.elements().boundingBox();
        return cy.nodes('[kind="screen"]').filter((n: any) => !n.hasClass('gone')).map((n: any) => {
          const p = n.position();
          const d = g.getImageData(Math.round((p.x - bb.x1) * scale), Math.round((p.y - bb.y1) * scale), 1, 1).data;
          return { score: n.data('score'), rgb: `rgb(${d[0]}, ${d[1]}, ${d[2]})` };
        });
      });
      assert.ok(px.length >= 4, 'sampled the PNG');
      for (const p of px) assert.equal(p.rgb, hexRgb(ramp[binOf(p.score)]!), `PNG pixel of a node scored ${p.score}`);
    });
  });
}

test('viewer.all.digest-ramp-label: the static SVG at svg/<snapshotId>.svg uses the light ramp and the label', () => {
  for (const id of ['demo-desktop', 'demo-phone']) {
    const svg = readFileSync(join(site, `svg/${id}.svg`), 'utf8');
    assert.ok(svg.includes(`>${DIGEST_LABEL}</text>`), `${id}: the legend names the digest score`);
    assert.doesNotMatch(svg, />Score<\/text>/);
    const fills = [...svg.matchAll(/<circle [^>]*fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]!);
    assert.ok(fills.length >= 5, `${id}: read the fills`);
    for (const f of fills) assert.ok((DIGEST_RAMP.light as readonly string[]).includes(f), `${id}: fill ${f} is a light ramp step`);
    // The legend row fits inside the picture.
    const width = Number(svg.match(/^<svg [^>]*width="(\d+)"/)![1]);
    const xs = [...svg.matchAll(/<text x="([\d.]+)" y="58"[^>]*>([^<]*)<\/text>/g)].map((m) => Number(m[1]) + m[2]!.length * 6);
    assert.ok(Math.max(...xs) <= width, `${id}: legend ends at ${Math.max(...xs)} of ${width}`);
  }
});

for (const scheme of SCHEMES) {
  test(`Dark toggle, ${scheme}: starts from the OS, switches the theme and its label, and sets the export theme`, { timeout: 90_000 }, async () => {
    // withViewer asserts the start: data-theme is the OS colour scheme.
    await withViewer('desktop-suite', scheme, {}, async (page) => {
      const other = scheme === 'dark' ? 'light' : 'dark';
      const label = (th: string) => (th === 'dark' ? 'Light' : 'Dark');
      const surface = (th: 'light' | 'dark') => (globalThis as any).AriadneShared.PALETTE[th].surface;
      const read = () => page.evaluate(() => ({
        theme: document.documentElement.getAttribute('data-theme'),
        text: document.getElementById('theme')!.textContent,
        name: document.getElementById('theme')!.getAttribute('aria-label'),
        svg: (window as any).ariadneViewer.currentSvg() as string,
      }));
      let r = await read();
      assert.equal(r.text, label(scheme));
      assert.equal(r.name, null, 'the visible text names the button');
      assert.match(r.svg, new RegExp(`<rect width="100%" height="100%" fill="${surface(scheme)}"/>`));
      await page.click('#theme');
      r = await read();
      assert.equal(r.theme, other);
      assert.equal(r.text, label(other));
      assert.match(r.svg, new RegExp(`<rect width="100%" height="100%" fill="${surface(other)}"/>`));
      await page.click('#theme');
      assert.equal((await read()).theme, scheme);
    });
  });
}

test('viewer targets: with a fine pointer above 720px the control sizes and field text are unchanged', { timeout: 90_000 }, async () => {
  await withViewer('desktop-suite', 'light', {}, async (page) => {
    const sizes = await page.evaluate(() => ['#role', '#search', '#fit', '#theme', '#q-controls'].map((q) => {
      const s = getComputedStyle(document.querySelector(q)!);
      return [q, s.minHeight, s.fontSize];
    }));
    assert.deepEqual(sizes, [['#role', '32px', '12px'], ['#search', '32px', '14px'], ['#fit', '32px', '14px'], ['#theme', '32px', '14px'], ['#q-controls', '24px', '13px']]);
  });
});

test('every viewer known-failure file is covered by a planned check (judged before the first test too)', () => {
  assertFilesPlanned();
});
