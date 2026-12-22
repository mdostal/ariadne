// Story collector-structure-facts: the collector's raw structure facts (landmarks with boxes, step
// markers, and per control required / groupId / landmark / navLandmark), their storage in
// graph.json and graph.sqlite, the read-only collector, the unchanged signature, and crawl safety.
// Specs: .pHive/epics/ui-complexity-scoring/specs/collector-structure-facts.feature.
// Every expected list below was written by hand from test/fixtures/pages/v2-app.ts and
// test/fixtures/README.md ("Structure facts planted"), not captured from the collector.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildConfig, DEFAULTS, type CrawlConfig } from '../src/config.ts';
import { crawl, toControl } from '../src/crawler.ts';
import { makeSafety } from '../src/safety.ts';
import { stateSignature } from '../src/signature.ts';
import type { Graph, Landmark, RawControl, RawPage, StepMarkers } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { assetRoutes } from './fixtures/pages/index.ts';
import { rawControl, rawPage } from './helpers.ts';

// The collector exactly as the crawler injects it (src/crawler.ts COLLECT_SRC).
const COLLECT_SRC = readFileSync(new URL('../src/browser/collect.js', import.meta.url), 'utf8').trim();
const VIEW = { width: 1280, height: 800 };

let fx: Fixture;
let browser: Browser;
let page: Page;
const made: string[] = [];

before(async () => {
  fx = await startFixture();
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: VIEW });
});
after(async () => {
  await browser.close();
  await fx.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-facts-'));
  made.push(d);
  return d;
}

async function collect(): Promise<RawPage> {
  return (await page.evaluate(`(${COLLECT_SRC})({})`)) as RawPage;
}

async function collectOn(route: string): Promise<RawPage> {
  await page.goto(new URL(route, fx.url).href);
  return collect();
}

async function collectHtml(html: string): Promise<RawPage> {
  await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
  return collect();
}

// ---------- The hand-written expected facts ----------

/** [key, required, groupId, landmark, navLandmark] */
type Fact = [string, boolean | null, string | null, number | null, number | null];
/** A landmark's role and name, and a selector for the element it must come from (for the box). */
type LandmarkSpec = [Landmark['role'], string | null, string];

type FactFields = Pick<RawControl, 'key' | 'required' | 'groupId' | 'landmark' | 'navLandmark'>;
const factsOf = (raw: { controls: FactFields[] }): Fact[] =>
  raw.controls.map((c) => [c.key, c.required, c.groupId, c.landmark, c.navLandmark]);

const NO_STEPS: StepMarkers = { ariaCurrentStep: false, text: null, current: null, total: null, progressbar: false, stepList: false };

// The header link sits in the banner (landmark 0) and in no group.
const HEADER: Fact[] = [['link|Fixture v2|0', null, null, 0, null]];
// The main nav (landmark 1): an outer ul (list:0) and four nested lists (list:1..list:4), the
// innermost list wins. Every nav link has landmark = navLandmark = 1.
const NAV: Fact[] = [
  ['link|Campaigns|0', null, 'list:0', 1, 1],
  ['link|Spring sale|0', null, 'list:1', 1, 1],
  ['link|Campaign wizard|0', null, 'list:1', 1, 1],
  ['link|Audience|0', null, 'list:0', 1, 1],
  ['link|Segments|0', null, 'list:2', 1, 1],
  ['link|Settings|0', null, 'list:0', 1, 1],
  ['link|Profile|0', null, 'list:3', 1, 1],
  ['link|Help|0', null, 'list:0', 1, 1],
  ['link|FAQ|0', null, 'list:4', 1, 1],
];
const BANNER: LandmarkSpec = ['banner', null, 'body > header'];
const MAIN_NAV: LandmarkSpec = ['navigation', 'Main', 'nav[aria-label="Main"]'];
const MAIN: LandmarkSpec = ['main', null, 'main'];

interface Expected {
  landmarks: LandmarkSpec[];
  facts: Fact[];
  stepMarkers: StepMarkers;
}

const EXPECTED: Record<string, Expected> = {
  '/v2/': {
    landmarks: [
      BANNER, MAIN_NAV,
      ['search', 'Site search', 'form[role="search"]'],
      MAIN,
      ['region', 'Highlights', 'section[aria-label="Highlights"]'],
      ['complementary', 'Tips', 'aside[aria-label="Tips"]'],
      ['contentinfo', null, 'body > footer'],
    ],
    facts: [
      ...HEADER, ...NAV,
      // The search landmark (2): an optional searchbox and its submit button.
      ['searchbox|Search|0', false, null, 2, null],
      ['button|Search|0', null, null, 2, null],
      // Main (3): the Highlights region's ul is list:5 (no links); "More places" is list:6.
      ['link|Dead end|0', null, 'list:6', 3, null],
      ['link|Legacy area|0', null, 'list:6', 3, null],
      ['link|Crawler policy links|0', null, 'list:6', 3, null],
      ['link|Tall page|0', null, 'list:6', 3, null],
    ],
    stepMarkers: NO_STEPS,
  },
  '/v2/campaigns': {
    landmarks: [BANNER, MAIN_NAV, MAIN],
    facts: [
      ...HEADER, ...NAV,
      // The campaign ul is the sixth list (after the nav's five).
      ['link|Spring sale|1', null, 'list:5', 2, null],
      ['link|Summer launch|0', null, 'list:5', 2, null],
      ['link|Autumn digest|0', null, 'list:5', 2, null],
      // The stats table's row-header links.
      ['link|Spring sale|2', null, 'table:0', 2, null],
      ['link|Summer launch|1', null, 'table:0', 2, null],
      ['link|Autumn digest|1', null, 'table:0', 2, null],
      ['button|New campaign|0', null, null, 2, null],
      // The closed dialog's controls: in main, in no group; its unnamed form is no landmark.
      ['textbox|Campaign name|0', true, null, 2, null],
      ['button|Create|0', null, null, 2, null],
      ['button|Close|0', null, null, 2, null],
    ],
    stepMarkers: NO_STEPS,
  },
  '/v2/campaigns/new/step-2': {
    landmarks: [BANNER, MAIN],
    facts: [
      ...HEADER,
      // The Progress ol (list:0) and the audience ul (list:1) hold no control.
      ['link|Back|0', null, null, 1, null],
      ['link|Next|0', null, null, 1, null],
      ['link|Exit wizard|0', null, null, 1, null],
    ],
    stepMarkers: { ariaCurrentStep: true, text: 'Step 2 of 3', current: 2, total: 3, progressbar: false, stepList: true },
  },
  '/v2/audience': {
    landmarks: [BANNER, MAIN_NAV, MAIN],
    facts: [
      ...HEADER, ...NAV,
      ['button|Refresh list|0', null, null, 2, null],
      ['link|View segments|0', null, null, 2, null],
    ],
    stepMarkers: NO_STEPS,
  },
  '/v2/audience/segments': {
    landmarks: [BANNER, MAIN_NAV, MAIN],
    facts: [
      ...HEADER, ...NAV,
      ['link|Active|0', null, 'grid:0', 2, null],
      ['link|Dormant|0', null, 'grid:0', 2, null],
    ],
    stepMarkers: NO_STEPS,
  },
  '/v2/settings': {
    // main has an id but no name; the form is a landmark because it is named "Profile".
    landmarks: [BANNER, MAIN_NAV, MAIN, ['form', 'Profile', 'form[aria-label="Profile"]']],
    facts: [
      ...HEADER, ...NAV,
      ['textbox|Display name|0', true, null, 3, null],
      ['textbox|Email|0', true, null, 3, null],
      ['textbox|Bio|0', false, null, 3, null],
      ['button|Save settings|0', null, null, 3, null],
    ],
    stepMarkers: NO_STEPS,
  },
  '/v2/dead-end': { landmarks: [], facts: [], stepMarkers: NO_STEPS },
};

// ---------- AC1: the facts equal the hand-written list per page ----------

for (const [route, want] of Object.entries(EXPECTED)) {
  test(`AC1: ${route} structure facts equal the hand-written list`, async () => {
    const raw = await collectOn(route);
    assert.deepEqual(raw.landmarks!.map((l) => [l.role, l.name]), want.landmarks.map(([r, n]) => [r, n]), 'landmarks');
    // Boxes: within 2 px of the element's own bounding box, in page coordinates.
    const scroll = (await page.evaluate('[window.scrollX, window.scrollY]')) as [number, number];
    for (const [i, [role, , sel]] of want.landmarks.entries()) {
      const bb = await page.locator(sel).boundingBox();
      assert.ok(bb, `${route} ${role}: ${sel} has a box`);
      const got = raw.landmarks![i].box;
      const exp = { x: bb.x + scroll[0], y: bb.y + scroll[1], width: bb.width, height: bb.height };
      for (const k of ['x', 'y', 'width', 'height'] as const) {
        assert.ok(Math.abs(got[k] - exp[k]) <= 2, `${route} ${role} box.${k}: ${got[k]} vs ${exp[k]}`);
      }
      assert.ok(got.width > 0 && got.height > 0, `${route} ${role} box is non-zero`);
    }
    assert.deepEqual(factsOf(raw), want.facts, 'controls');
    assert.deepEqual(raw.stepMarkers, want.stepMarkers, 'stepMarkers');
  });
}

// ---------- PANT-3229: progress indicators (Zeigarnik) ----------

test('PANT-3229: stepMarkers report a visible progress bar and a visible list of steps; hidden ones and plain lists do not count', async () => {
  const markers = async (html: string) => (await collectHtml(html)).stepMarkers!;
  assert.deepEqual(await markers('<div role="progressbar" aria-valuenow="2" aria-valuemax="4" style="width:200px;height:8px;background:#ccc"></div>'),
    { ...NO_STEPS, progressbar: true });
  assert.equal((await markers('<progress value="2" max="4"></progress>')).progressbar, true);
  assert.equal((await markers('<progress hidden value="2" max="4"></progress><div role="progressbar" style="display:none"></div>')).progressbar, false);
  assert.equal((await markers('<ol aria-label="Checkout steps"><li>Cart</li><li>Address</li><li>Pay</li></ol>')).stepList, true);
  assert.equal((await markers('<span id="pl">Your progress</span><ul aria-labelledby="pl"><li>One</li><li>Two</li></ul>')).stepList, true);
  assert.equal((await markers('<nav><a href="#a">Cart</a> <a href="#b" aria-current="step">Pay</a></nav>')).stepList, true);
  assert.equal((await markers('<ol aria-label="Steps"><li>Only one</li></ol>')).stepList, false, 'one item is no list of steps');
  assert.equal((await markers('<ul aria-label="Features"><li>Fast</li><li>Small</li></ul>')).stepList, false, 'a list not about steps');
  assert.equal((await markers('<ol aria-label="Steps" style="display:none"><li>A</li><li>B</li></ol>')).stepList, false, 'hidden');
});

// ---------- AC2: required ----------

test('AC2: /v2/settings required is true for required and aria-required, false for bio, null for buttons and links', async () => {
  const raw = await collectOn('/v2/settings');
  const by = (pred: (c: RawPage['controls'][0]) => boolean) => raw.controls.filter(pred);
  assert.equal(by((c) => c.tag === 'input' && c.type === 'email')[0].required, true, 'email (required attribute)');
  assert.equal(by((c) => c.name === 'Display name')[0].required, true, 'name (aria-required="true")');
  assert.equal(by((c) => c.tag === 'textarea')[0].required, false, 'bio');
  const others = by((c) => c.role === 'button' || c.role === 'link');
  assert.ok(others.length >= 10);
  assert.ok(others.every((c) => c.required === null), 'buttons and links have required null');
});

test('AC2: a submit input is a button (null); a required checkbox and an aria-required select are true', async () => {
  const raw = await collectHtml(`<form aria-label="F">
    <label>Agree <input type="checkbox" required></label>
    <label>Plan <select aria-required="true"><option>A</option></select></label>
    <label>Note <input></label>
    <input type="submit" value="Go"> <input type="reset">
    <div role="switch" tabindex="0" aria-checked="false" aria-required="true">Dark</div>
    <a href="#x">More</a></form>`);
  assert.deepEqual(raw.controls.map((c) => [c.role, c.name, c.required]), [
    ['checkbox', 'Agree', true],
    ['combobox', 'Plan A', true],
    ['textbox', 'Note', false],
    ['button', 'Go', null],
    ['button', 'Reset', null],
    ['switch', 'Dark', true],
    ['link', 'More', null],
  ]);
});

// ---------- AC3: groupId ----------

test('AC3: /v2/campaigns list:5 and table:0, null outside containers; /v2/audience/segments grid:0', async () => {
  const camp = await collectOn('/v2/campaigns');
  const group = (raw: RawPage, name: string, nth: number) => raw.controls.find((c) => c.name === name && c.nth === nth)!.groupId;
  for (const n of ['Summer launch', 'Autumn digest']) {
    assert.equal(group(camp, n, 0), 'list:5', `${n} in the campaign ul`);
    assert.equal(group(camp, n, 1), 'table:0', `${n} in the stats table`);
  }
  assert.equal(group(camp, 'Spring sale', 1), 'list:5');
  assert.equal(group(camp, 'Spring sale', 2), 'table:0');
  for (const n of ['Fixture v2', 'New campaign', 'Campaign name', 'Create', 'Close']) assert.equal(group(camp, n, 0), null, n);

  const seg = await collectOn('/v2/audience/segments');
  assert.equal(group(seg, 'Active', 0), 'grid:0');
  assert.equal(group(seg, 'Dormant', 0), 'grid:0');
});

test('AC3: the innermost container wins; an explicit role decides the kind; n counts per kind', async () => {
  const raw = await collectHtml(`
    <ul><li><a href="#a">Outer</a><ol><li><a href="#b">Inner</a></li></ol></li></ul>
    <table role="grid"><tr><td role="gridcell"><a href="#c">In grid table</a></td></tr></table>
    <ul role="tablist"><li><a href="#d">In tablist</a></li></ul>
    <table role="presentation"><tr><td><a href="#e">In layout table</a></td></tr></table>
    <table><tr><td><ul><li><a href="#f">List in table</a></li></ul></td></tr></table>
    <div role="list"><div role="listitem"><a href="#g">Aria list</a></div></div>
    <a href="#h">Loose</a>`);
  assert.deepEqual(raw.controls.map((c) => [c.name, c.groupId]), [
    ['Outer', 'list:0'],
    ['Inner', 'list:1'],
    ['In grid table', 'grid:0'],
    ['In tablist', null],
    ['In layout table', null],
    ['List in table', 'list:2'],
    ['Aria list', 'list:3'],
    ['Loose', null],
  ]);
});

// ---------- AC4: landmarks and indices ----------

test('AC4: the hub has one of each landmark in markup order; nav links point at the nav, main links do not', async () => {
  const raw = await collectOn('/v2/');
  assert.deepEqual(raw.landmarks!.map((l) => [l.role, l.name]), [
    ['banner', null], ['navigation', 'Main'], ['search', 'Site search'], ['main', null],
    ['region', 'Highlights'], ['complementary', 'Tips'], ['contentinfo', null],
  ]);
  assert.ok(raw.landmarks!.every((l) => l.box.width > 0 && l.box.height > 0), 'every box is non-zero');
  // Markup order is top-to-bottom here.
  const ys = raw.landmarks!.filter((l) => l.role !== 'region').map((l) => l.box.y);
  assert.deepEqual(ys, [...ys].sort((a, b) => a - b));
  const nav = raw.landmarks!.findIndex((l) => l.role === 'navigation');
  const main = raw.landmarks!.findIndex((l) => l.role === 'main');
  const navLinks = raw.controls.filter((c) => c.role === 'link' && ['Campaigns', 'Segments', 'FAQ'].includes(c.name));
  assert.equal(navLinks.length, 3);
  for (const c of navLinks) {
    assert.equal(c.landmark, nav, `${c.name} landmark`);
    assert.equal(c.navLandmark, nav, `${c.name} navLandmark`);
  }
  const dead = raw.controls.find((c) => c.name === 'Dead end')!;
  assert.equal(dead.landmark, main);
  assert.equal(dead.navLandmark, null);
});

test('AC4: scoped header/footer, unnamed form/section, other roles and hidden landmarks are not landmarks', async () => {
  const raw = await collectHtml(`
    <div role="banner">Top</div>
    <article><header>Post head</header><p>Body</p><footer>Post foot</footer></article>
    <form><input name="unnamed-form"></form>
    <section><p>Unnamed section</p></section>
    <nav style="display:none"><a href="#h">Hidden nav</a></nav>
    <header role="presentation">Not a banner</header>
    <span id="lbl">Filters</span><form aria-labelledby="lbl"><input name="q"></form>
    <div role="region" aria-label="Notes"><nav aria-label="Inner"><a href="#n">Note link</a></nav></div>
    <search><input type="search" name="s"></search>`);
  assert.deepEqual(raw.landmarks!.map((l) => [l.role, l.name]), [
    ['banner', null], ['form', 'Filters'], ['region', 'Notes'], ['navigation', 'Inner'], ['search', null],
  ]);
  const link = raw.controls.find((c) => c.name === 'Note link')!;
  assert.deepEqual([link.landmark, link.navLandmark], [3, 3], 'innermost landmark and enclosing nav');
  const hidden = raw.controls.find((c) => c.name === 'Hidden nav')!;
  assert.deepEqual([hidden.landmark, hidden.navLandmark], [null, null], 'a hidden nav is no landmark');
  assert.equal(raw.controls.find((c) => c.name === 'unnamed-form')!.landmark, null);
});

// ---------- AC5: step markers ----------

test('AC5: wizard step 2 has step markers; the dead end has none and no landmarks', async () => {
  const step = await collectOn('/v2/campaigns/new/step-2');
  assert.deepEqual(step.stepMarkers, { ariaCurrentStep: true, text: 'Step 2 of 3', current: 2, total: 3, progressbar: false, stepList: true });
  const dead = await collectOn('/v2/dead-end');
  assert.deepEqual(dead.stepMarkers, { ariaCurrentStep: false, text: null, current: null, total: null, progressbar: false, stepList: false });
  assert.deepEqual(dead.landmarks, []);
});

test('AC5: the first "Step n of m" match wins, case-insensitive, whitespace collapsed', async () => {
  const raw = await collectHtml('<p>step  4\n of 9</p><p>Step 1 of 2</p>');
  assert.deepEqual(raw.stepMarkers, { ariaCurrentStep: false, text: 'step 4 of 9', current: 4, total: 9, progressbar: false, stepList: false });
});

// ---------- AC7: read-only collector ----------

for (const route of ['/', ...Object.keys(EXPECTED)]) {
  test(`AC7: the collector leaves ${route} unchanged (outerHTML, scroll, activeElement)`, async () => {
    // A short viewport so the page can scroll; a focused field or link so activeElement means something.
    const p = await browser.newPage({ viewport: { width: 1280, height: 240 } });
    try {
      await p.goto(new URL(route, fx.url).href);
      const r = (await p.evaluate(`(() => {
        const f = document.querySelector('input, textarea, a[href]');
        if (f) f.focus({ preventScroll: true });
        window.scrollTo(0, 60);
        const before = { html: document.documentElement.outerHTML, x: window.scrollX, y: window.scrollY, active: document.activeElement };
        const out = (${COLLECT_SRC})({});
        return {
          controls: out.controls.length,
          canScroll: document.documentElement.scrollHeight > window.innerHeight + 60,
          focused: !!f,
          before: { html: before.html, x: before.x, y: before.y },
          after: { html: document.documentElement.outerHTML, x: window.scrollX, y: window.scrollY },
          sameActive: document.activeElement === before.active,
          activeTag: document.activeElement && document.activeElement.tagName,
        };
      })()`)) as {
        controls: number; canScroll: boolean; focused: boolean; sameActive: boolean; activeTag: string;
        before: { html: string; x: number; y: number }; after: { html: string; x: number; y: number };
      };
      assert.equal(r.after.html, r.before.html, 'outerHTML');
      assert.equal(r.after.x, r.before.x, 'scrollX');
      assert.equal(r.after.y, r.before.y, 'scrollY');
      assert.ok(r.sameActive, `activeElement (${r.activeTag})`);
      if (r.canScroll) assert.equal(r.before.y, 60, 'the page was scrolled before collecting');
      if (r.focused) assert.notEqual(r.activeTag, 'BODY', 'something was focused before collecting');
    } finally {
      await p.close();
    }
  });
}

// ---------- AC7: the signature is unchanged ----------

test('AC7: the structure facts do not enter the state signature', () => {
  const controls = [rawControl({ role: 'link', name: 'Home' }), rawControl({ name: 'Save' })];
  const bare = rawPage({ controls });
  const filled = rawPage({
    controls: controls.map((c, i) => ({ ...c, required: i === 1 ? true : null, groupId: 'list:0', landmark: 0, navLandmark: 0 })),
    landmarks: [{ role: 'navigation', name: 'Main', box: { x: 0, y: 0, width: 10, height: 10 } }],
    stepMarkers: { ariaCurrentStep: true, text: 'Step 1 of 2', current: 1, total: 2 },
  });
  assert.equal(stateSignature(filled, DEFAULTS.signature).id, stateSignature(bare, DEFAULTS.signature).id);
});

// (route, state id) of the crawl of '/' below, recorded with the collector before this story
// (commit a5a9079), sorted. Same config, same fixture: same ids, or the signature moved.
const BASELINE_IDS: [string, string][] = [
  ['/', '313e183e0b41ecf9'], ['/', '4f2cfb4714bf00ab'], ['/', '52b00b671056d054'], ['/', 'a172f94611c2db40'],
  ['/about', '04cd19fcec1f466c'], ['/about', '5176761de82dc51e'], ['/about', '72890faf12a98a9b'],
  ['/about?from=menu', '540d1f4cdd6c2468'], ['/about?from=menu', '6ea88e6b62083001'], ['/about?from=menu', 'ccff3bca10c2f838'],
  ['/about?region=eu', '0add4a63ed3341f1'], ['/about?region=eu', '1ba88251171b5248'], ['/about?region=eu', 'd2f6296b40311a57'],
  ['/about?region=us', '2ae83b8785b7f067'], ['/about?region=us', '64e1712e67ac4190'], ['/about?region=us', 'f45b91a423797faf'],
  ['/pricing', '15253d2f36b5d91a'], ['/pricing', '45c423348da92815'],
  ['/tall', '0de84c3b6ec26078'], ['/tall?from=bottom', '2a0f6e69dd69d77c'],
];

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };

interface Run {
  graph: Graph;
  runDir: string;
  hits: Fixture['hits'];
}

async function run(config: CrawlConfig): Promise<Run> {
  fx.hits.length = 0;
  fx.crossOriginHits.length = 0;
  const { graph, runDir } = await crawl({ config, viewport: 'desktop', log: () => {} });
  const hits = fx.hits.slice();
  fx.hits.length = 0;
  return { graph, runDir, hits };
}

let rootRun: Promise<Run> | undefined;
/** The crawler test's crawl of '/', screenshots off. Shared by the tests that read it. */
const rootCrawl = () => (rootRun ??= run(buildConfig({
  target: 'fixture',
  startUrl: fx.url,
  budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
  politeness: POLITENESS,
  screenshots: false,
  outDir: tmp(),
})));

let v2Run: Promise<Run> | undefined;
/** The fixture-app crawl from the v2 hub, default safety config. Shared by the tests that read it. */
const v2Crawl = () => (v2Run ??= run(buildConfig({
  target: 'fixture-v2',
  startUrl: fx.v2Url,
  budget: { maxStates: 60, maxDepth: 6, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
  politeness: POLITENESS,
  screenshots: false,
  // Keep the crawl on v2: the hub's /tall link would otherwise re-walk every v1 page. Not a safety setting.
  excludeRoutes: ['^/(tall|pricing|about)', '^/$'],
  outDir: tmp(),
})));

test('AC7: the state ids of a crawl of "/" equal those recorded before this change', async () => {
  const { graph } = await rootCrawl();
  assert.equal(graph.snapshot.status, 'complete');
  const got = graph.states.map((s) => [s.route, s.id] as [string, string]).sort((a, b) => (a.join(' ') < b.join(' ') ? -1 : 1));
  assert.deepEqual(got, BASELINE_IDS);
});

// ---------- AC6: storage in graph.json and graph.sqlite ----------

test('AC6: toControl copies required, groupId, landmark and navLandmark', () => {
  const safety = makeSafety(DEFAULTS.safety, 'https://app.test/');
  const c = toControl(rawControl({ role: 'link', name: 'Docs', required: true, groupId: 'list:2', landmark: 1, navLandmark: 1 }), safety);
  assert.deepEqual([c.required, c.groupId, c.landmark, c.navLandmark], [true, 'list:2', 1, 1]);
  const n = toControl(rawControl(), safety);
  assert.deepEqual([n.required, n.groupId, n.landmark, n.navLandmark], [null, null, null, null]);
});

test('AC6: a v2 crawl stores the facts on every State and Control, in graph.json and graph.sqlite', async () => {
  const { graph, runDir } = await v2Crawl();
  assert.equal(graph.snapshot.status, 'complete');
  assert.ok(graph.states.length >= 8, `${graph.states.length} states`);

  for (const s of graph.states) {
    assert.ok(Array.isArray(s.landmarks), `${s.route} landmarks`);
    assert.ok(s.stepMarkers && typeof s.stepMarkers.ariaCurrentStep === 'boolean', `${s.route} stepMarkers`);
    // Filled since story quality-facts-collector (default quality.facts & quality.axe = true).
    assert.ok(s.styles !== null && typeof s.styles.sampled === 'number', `${s.route} styles`);
    assert.ok(Array.isArray(s.contrastSamples), `${s.route} contrastSamples (audits: ${JSON.stringify(s.audits)})`);
    for (const c of s.controls) {
      assert.ok(c.required === null || typeof c.required === 'boolean', `${c.key} required`);
      assert.ok(c.groupId === null || /^(list|table|grid):\d+$/.test(c.groupId), `${c.key} groupId ${c.groupId}`);
      assert.ok(c.landmark === null || (Number.isInteger(c.landmark) && c.landmark < s.landmarks!.length), `${c.key} landmark`);
      assert.ok(c.navLandmark === null || s.landmarks![c.navLandmark].role === 'navigation', `${c.key} navLandmark`);
    }
  }

  // Every state of an AC1 route carries exactly the hand-written facts (its controls are the same
  // whether or not the dialog is open).
  const routeOf: Record<string, string> = { '/v2/': '/v2' };
  for (const [route, want] of Object.entries(EXPECTED)) {
    const states = graph.states.filter((s) => s.route === (routeOf[route] ?? route));
    assert.ok(states.length >= 1, `the crawl reached ${route}`);
    for (const s of states) {
      assert.deepEqual(s.landmarks!.map((l) => [l.role, l.name]), want.landmarks.map(([r, n]) => [r, n]), `${route} landmarks`);
      assert.deepEqual(factsOf(s), want.facts, `${route} controls (dialogs: ${s.dialogs.join(', ')})`);
      assert.deepEqual(s.stepMarkers, want.stepMarkers, `${route} stepMarkers`);
    }
  }

  // graph.sqlite carries the same values.
  const db = new DatabaseSync(join(runDir, 'graph.sqlite'));
  try {
    const rows = db.prepare('SELECT id, landmarks_json, step_markers_json, styles_json, contrast_samples_json FROM states').all() as Record<string, string | null>[];
    assert.equal(rows.length, graph.states.length);
    for (const r of rows) {
      const s = graph.states.find((x) => x.id === r.id)!;
      assert.deepEqual(JSON.parse(r.landmarks_json!), s.landmarks, `${s.route} landmarks_json`);
      assert.deepEqual(JSON.parse(r.step_markers_json!), s.stepMarkers, `${s.route} step_markers_json`);
      assert.deepEqual(JSON.parse(r.styles_json!), s.styles, `${s.route} styles_json`);
      assert.deepEqual(JSON.parse(r.contrast_samples_json!), s.contrastSamples, `${s.route} contrast_samples_json`);
    }
    const ctl = db.prepare('SELECT state_id, key, required, group_id, landmark, nav_landmark FROM controls').all() as Record<string, string | number | null>[];
    assert.equal(ctl.length, graph.states.reduce((n, s) => n + s.controls.length, 0));
    const want = new Map(graph.states.flatMap((s) => s.controls.map((c) => [`${s.id} ${c.key}`, [c.required === null ? null : c.required ? 1 : 0, c.groupId, c.landmark, c.navLandmark]] as const)));
    for (const r of ctl) {
      assert.deepEqual([r.required, r.group_id, r.landmark, r.nav_landmark], want.get(`${r.state_id} ${r.key}`), `${r.state_id} ${r.key}`);
    }
    // Some rows carry each kind of filled value, so the comparison above is not all-null.
    assert.ok(ctl.some((r) => r.required === 1) && ctl.some((r) => r.required === 0));
    assert.ok(ctl.some((r) => r.group_id === 'grid:0') && ctl.some((r) => r.group_id === 'table:0'));
    assert.ok(ctl.some((r) => r.nav_landmark === 1));
  } finally {
    db.close();
  }
});

// ---------- AC8: crawl safety ----------

/** Gaps between consecutive page requests. Assets (an <img> on /v2/robots-links) load with their page. */
const pageGaps = (hits: Fixture['hits']): number[] => {
  const pages = hits.filter((h) => !(h.path in assetRoutes));
  return pages.slice(1).map((h, i) => h.at - pages[i].at);
};

test('AC8: the v2 crawl never requests a risky target, maps them as unactivated edges, sends only GET, keeps the pause', async () => {
  const { graph, hits } = await v2Crawl();
  const paths = hits.map((h) => h.path);
  for (const p of ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/v2/api/mutate']) {
    assert.ok(!paths.includes(p), `${p} was requested`);
  }
  assert.deepEqual(hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  assert.deepEqual(fx.crossOriginHits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the cross-origin listener');
  for (const name of ['Publish', 'Create', 'Save settings']) {
    const edges = graph.edges.filter((e) => e.label.endsWith(`"${name}"`));
    assert.ok(edges.length >= 1, `an edge for ${name}`);
    assert.ok(edges.every((e) => !e.activated && e.to === null && e.risk !== null), `${name} is never activated`);
  }
  // The politeness pause is unchanged: consecutive page requests are at least actionDelayMs apart.
  assert.ok(hits.length > 8);
  assert.ok(Math.min(...pageGaps(hits)) >= POLITENESS.actionDelayMs, `smallest gap ${Math.min(...pageGaps(hits))} ms`);
});

test('AC8: the "/" crawl never requests /deleted, /signup-done or /checkout and sends only GET', async () => {
  const { graph, hits } = await rootCrawl();
  const paths = hits.map((h) => h.path);
  for (const p of ['/deleted', '/signup-done', '/checkout', '/api/mutate']) assert.ok(!paths.includes(p), `${p} was requested`);
  assert.deepEqual(hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  for (const name of ['Delete everything', 'Get started', 'Checkout']) {
    const edges = graph.edges.filter((e) => e.label.endsWith(`"${name}"`));
    assert.ok(edges.length >= 1, `an edge for ${name}`);
    assert.ok(edges.every((e) => !e.activated && e.to === null && e.risk !== null), `${name} is never activated`);
  }
  // The '/' states carry structure facts too: v1's bare <nav> is a navigation landmark.
  const home = graph.states.find((s) => s.route === '/' && s.depth === 0)!;
  assert.deepEqual(home.landmarks!.map((l) => l.role), ['navigation']);
  assert.equal(home.controls.find((c) => c.name === 'Pricing')!.navLandmark, 0);
});
